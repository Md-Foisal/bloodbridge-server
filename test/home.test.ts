import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { needLevel } from "../src/app/modules/stats/stats.service.js";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

describe("blood need per group", () => {
  test("level rules", () => {
    assert.equal(needLevel(0, 0), "normal");
    assert.equal(needLevel(0, 2), "normal");
    assert.equal(needLevel(0, 3), "high");
    assert.equal(needLevel(1, 3), "high");
    assert.equal(needLevel(2, 6), "critical");
    assert.equal(needLevel(0, 6), "critical");
  });

  test("all 8 groups from pending requests only, weighted by urgency, cached a minute", async () => {
    await api.requests.deleteMany({});
    const owner = await api.as("donor");
    await api.addRequest(owner, { bloodGroup: "O-", urgency: "critical" });
    await api.addRequest(owner, { bloodGroup: "O-", urgency: "critical" });
    await api.addRequest(owner, { bloodGroup: "A+", urgency: "urgent" });
    await api.addRequest(owner, { bloodGroup: "A+" }); // old one without urgency = normal
    await api.addRequest(owner, { bloodGroup: "B+" });
    await api.addRequest(owner, { bloodGroup: "B+", urgency: "critical", status: "inprogress" });
    await api.addRequest(owner, { bloodGroup: "AB-", urgency: "critical", status: "done" });

    const res = await api.request("GET", "/api/stats/need");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    const byGroup = Object.fromEntries(res.body.data.map((g: { bloodGroup: string }) => [g.bloodGroup, g]));
    assert.equal(res.body.data.length, 8);
    assert.deepEqual(byGroup["O-"], { bloodGroup: "O-", openCount: 2, criticalCount: 2, urgentCount: 0, score: 6, level: "critical", readyCount: 0, openAgo: 0 });
    assert.deepEqual(byGroup["A+"], { bloodGroup: "A+", openCount: 2, criticalCount: 0, urgentCount: 1, score: 3, level: "high", readyCount: 0, openAgo: 0 });
    assert.deepEqual(byGroup["B+"], { bloodGroup: "B+", openCount: 1, criticalCount: 0, urgentCount: 0, score: 1, level: "normal", readyCount: 0, openAgo: 0 });
    assert.deepEqual(byGroup["AB-"], { bloodGroup: "AB-", openCount: 0, criticalCount: 0, urgentCount: 0, score: 0, level: "normal", readyCount: 0, openAgo: 0 });
  });
});

describe("need: ready donors and the open count a day ago", () => {
  test("ready matches the band, openAgo goes by createdAt, status history and donation date", async () => {
    const { addDays, dhakaDate } = await import("../src/app/utils/dates.js");
    await api.requests.deleteMany({});
    await api.users.deleteMany({});
    const today = dhakaDate();
    const h = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 36e5);
    const owner = await api.as("donor", { bloodGroup: "B-" }); // ready
    await api.as("donor", { bloodGroup: "B-", lastDonatedAt: addDays(today, -20) }); // resting
    await api.as("donor", { bloodGroup: "A+", available: false });
    await api.as("donor", { bloodGroup: "A+" }); // ready

    const later = addDays(today, 3);
    // open then and now
    await api.addRequest(owner, { bloodGroup: "B-", createdAt: h(48), donationDate: later });
    // posted in the last 24 hours: open now, not then
    await api.addRequest(owner, { bloodGroup: "B-", createdAt: h(5), donationDate: later });
    await api.addRequest(owner, { bloodGroup: "B-", createdAt: h(2), donationDate: later });
    // open then, a donor came since: not open now
    await api.addRequest(owner, {
      bloodGroup: "A+",
      createdAt: h(40),
      donationDate: later,
      status: "inprogress",
      statusHistory: [
        { status: "pending", at: h(40), by: "x" },
        { status: "inprogress", at: h(3), by: "y" },
      ],
    });
    // taken then, back to pending since: open now, not then
    await api.addRequest(owner, {
      bloodGroup: "O-",
      createdAt: h(50),
      donationDate: later,
      statusHistory: [
        { status: "pending", at: h(50), by: "x" },
        { status: "inprogress", at: h(30), by: "y" },
        { status: "pending", at: h(1), by: "x" },
      ],
    });
    // its date was still ahead a day ago, now passed: open then, not now
    await api.addRequest(owner, { bloodGroup: "AB+", createdAt: h(60), donationDate: today, donationTime: "00:00" });
    // closed 2 hours ago: open then, not now
    await api.addRequest(owner, {
      bloodGroup: "AB-",
      createdAt: h(30),
      donationDate: later,
      status: "canceled",
      statusHistory: [
        { status: "pending", at: h(30), by: "x" },
        { status: "canceled", at: h(2), by: "x" },
      ],
    });
    // date passed before the 24 hours: never counted
    await api.addRequest(owner, { bloodGroup: "AB+", createdAt: h(90), donationDate: addDays(today, -3) });

    const need = (await api.request("GET", "/api/stats/need")).body.data;
    const of = (key: string) => Object.fromEntries(need.map((g: Record<string, number | string>) => [g.bloodGroup, g[key]]));
    assert.deepEqual(of("openCount"), { "A+": 0, "A-": 0, "B+": 0, "B-": 3, "AB+": 0, "AB-": 0, "O+": 0, "O-": 1 });
    assert.deepEqual(of("openAgo"), { "A+": 1, "A-": 0, "B+": 0, "B-": 1, "AB+": 1, "AB-": 1, "O+": 0, "O-": 0 });
    assert.deepEqual(of("readyCount"), { "A+": 1, "A-": 0, "B+": 0, "B-": 1, "AB+": 0, "AB-": 0, "O+": 0, "O-": 0 });

    // the band shows the very same numbers
    const band = (await api.request("GET", "/api/stats/band")).body.data;
    const list = (rows: Array<{ bloodGroup: string; count: number }>) => Object.fromEntries(rows.map((g) => [g.bloodGroup, g.count]));
    assert.deepEqual(list(band.requests.openByGroup), of("openCount"));
    assert.deepEqual(list(band.donors.availableByGroup), of("readyCount"));
  });
});

describe("activity feed", () => {
  test("newest events of all three kinds, no names or emails", async () => {
    await api.requests.deleteMany({});
    await api.users.deleteMany({});
    const t = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000);
    const owner = await api.as("donor", { createdAt: t(500), bloodGroup: "A-", district: "Sylhet" });
    await api.as("donor", { createdAt: t(5), bloodGroup: "O+", district: "Khulna" });
    await api.as("donor", { createdAt: t(1), bloodGroup: "B-", district: "Rajshahi", status: "blocked" });
    await api.addRequest(owner, { createdAt: t(30), bloodGroup: "AB+", recipientDistrict: "Dhaka", recipientName: "Secret Name" });
    await api.addRequest(owner, {
      createdAt: t(300),
      updatedAt: t(10),
      status: "done",
      bloodGroup: "O-",
      recipientDistrict: "Cumilla",
      donor: { id: "x", name: "Hidden Donor", email: "hidden@mail.com" },
      statusHistory: [
        { status: "pending", at: t(300), by: "a" },
        { status: "inprogress", at: t(200), by: "x" },
        { status: "done", at: t(10), by: "a" },
      ],
    });

    const res = await api.request("GET", "/api/stats/activity");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    const events = res.body.data;
    assert.deepEqual(
      events.slice(0, 3).map((e: { type: string; bloodGroup: string; district: string }) => [e.type, e.bloodGroup, e.district]),
      [
        ["donor_joined", "O+", "Khulna"],
        ["donation_done", "O-", "Cumilla"],
        ["request_posted", "AB+", "Dhaka"],
      ],
    );
    assert.ok(events.every((e: object) => Object.keys(e).sort().join() === "at,bloodGroup,district,type"));
    assert.doesNotMatch(res.text, /Secret|Hidden|@/);
    assert.ok(!events.some((e: { district: string }) => e.district === "Rajshahi"), "blocked users are left out");
  });

  test("8 by default, limit up to 20", async () => {
    const owner = await api.as("donor");
    for (let i = 0; i < 25; i++) await api.addRequest(owner, { createdAt: new Date(Date.now() - i * 1000) });
    assert.equal((await api.request("GET", "/api/stats/activity")).body.data.length, 8);
    assert.equal((await api.request("GET", "/api/stats/activity?limit=3")).body.data.length, 3);
    assert.equal((await api.request("GET", "/api/stats/activity?limit=500")).body.data.length, 8);
    assert.equal((await api.request("GET", "/api/stats/activity?limit=20")).body.data.length, 20);
  });
});

describe("faces", () => {
  test("only https photo links of active users, available first, newest first, cached", async () => {
    await api.users.deleteMany({});
    const t = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000);
    await api.as("donor", { image: "https://i.ibb.co/old.jpg", createdAt: t(100) });
    await api.as("donor", { image: "https://i.ibb.co/new.jpg", createdAt: t(1) });
    await api.as("donor", { image: "https://i.ibb.co/off.jpg", createdAt: t(0), available: false });
    await api.as("donor", { image: "https://i.ibb.co/blocked.jpg", createdAt: t(0), status: "blocked" });
    await api.as("donor", { image: "http://insecure.example/x.jpg", createdAt: t(0) });
    await api.as("donor", { image: null, createdAt: t(0) });
    await api.as("donor", { image: "https://randomuser.me/api/portraits/men/3.jpg", createdAt: t(0) });
    await api.as("donor", { image: "https://i.ibb.co/new.jpg", createdAt: t(2) });

    const res = await api.request("GET", "/api/stats/faces");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.deepEqual(res.body.data, ["https://i.ibb.co/new.jpg", "https://i.ibb.co/old.jpg", "https://i.ibb.co/off.jpg"]);
    assert.deepEqual((await api.request("GET", "/api/stats/faces?limit=1")).body.data, ["https://i.ibb.co/new.jpg"]);
  });

  test("5 by default, at most 8", async () => {
    await api.users.deleteMany({});
    for (let i = 0; i < 12; i++) await api.as("donor", { image: `https://i.ibb.co/p${i}.jpg` });
    assert.equal((await api.request("GET", "/api/stats/faces")).body.data.length, 5);
    assert.equal((await api.request("GET", "/api/stats/faces?limit=8")).body.data.length, 8);
    assert.equal((await api.request("GET", "/api/stats/faces?limit=50")).body.data.length, 5);
  });
});

describe("coverage map", () => {
  test("donors per district for one group, blocked left out, counts only, cached", async () => {
    await api.users.deleteMany({});
    await api.as("donor", { bloodGroup: "O-", districtId: "47" });
    await api.as("volunteer", { bloodGroup: "O-", districtId: "47" });
    await api.as("donor", { bloodGroup: "O-", districtId: "1" });
    await api.as("donor", { bloodGroup: "O-", districtId: "36", status: "blocked" });
    await api.as("donor", { bloodGroup: "O+", districtId: "36" });

    const res = await api.request("GET", "/api/stats/coverage?bloodGroup=O-");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.deepEqual(res.body.data, [
      { districtId: "47", donors: 2 },
      { districtId: "1", donors: 1 },
    ]);
    // a "+" the client forgot to encode still works
    assert.deepEqual((await api.request("GET", "/api/stats/coverage?bloodGroup=O+")).body.data, [{ districtId: "36", donors: 1 }]);
    // no group = everyone
    assert.equal((await api.request("GET", "/api/stats/coverage")).body.data.reduce((n: number, d: { donors: number }) => n + d.donors, 0), 4);
    assert.equal((await api.request("GET", "/api/stats/coverage?bloodGroup=XO")).status, 400);
  });
});

describe("right now: donation time still ahead", () => {
  test("stillAheadFilter uses dhaka time and treats a missing time as end of day", async () => {
    const { stillAheadFilter } = await import("../src/app/utils/dates.js");
    // 2026-12-23 09:15 in dhaka = 03:15 utc
    const at = Date.parse("2026-12-23T03:15:00Z");
    const f = stillAheadFilter(at) as { $or: Array<Record<string, unknown>> };
    assert.deepEqual(f.$or[0], { donationDate: { $gt: "2026-12-23" } });
    assert.deepEqual(f.$or[1], { donationDate: "2026-12-23", $or: [{ donationTime: { $gt: "09:15" } }, { donationTime: { $in: ["", null] } }] });
  });

  test("pending?current=true and /stats/need skip asks whose time has passed", async () => {
    const { addDays, dhakaDate } = await import("../src/app/utils/dates.js");
    await api.requests.deleteMany({});
    const owner = await api.as("donor");
    const today = dhakaDate();
    await api.addRequest(owner, { recipientName: "tomorrow", donationDate: addDays(today, 1), bloodGroup: "A-", urgency: "critical" });
    await api.addRequest(owner, { recipientName: "yesterday", donationDate: addDays(today, -1), bloodGroup: "A-", urgency: "critical" });
    await api.addRequest(owner, { recipientName: "today-late", donationDate: today, donationTime: "23:59", bloodGroup: "A-", urgency: "critical" });
    await api.addRequest(owner, { recipientName: "today-early", donationDate: today, donationTime: "00:00", bloodGroup: "A-" });
    await api.addRequest(owner, { recipientName: "today-no-time", donationDate: today, donationTime: "", bloodGroup: "A-" });

    const names = async (q: string) =>
      (await api.request("GET", `/api/requests/pending${q}`)).body.data.map((r: { recipientName: string }) => r.recipientName).sort();
    // asks whose time has passed are never on the public list now, with or without current
    // (23:59 and 00:00 could only flip in the first/last minute of the day in dhaka)
    assert.deepEqual(await names(""), ["today-late", "today-no-time", "tomorrow"]);
    assert.deepEqual(await names("?current=false"), ["today-late", "today-no-time", "tomorrow"]);
    assert.deepEqual(await names("?current=true"), ["today-late", "today-no-time", "tomorrow"]);
    assert.deepEqual(await names("?current=1&urgency=critical"), ["today-late", "tomorrow"]);
    assert.equal((await api.request("GET", "/api/requests/pending?current=maybe")).status, 400);

    const need = (await api.request("GET", "/api/stats/need")).body.data.find((g: { bloodGroup: string }) => g.bloodGroup === "A-");
    assert.equal(need.openCount, 3);
    assert.equal(need.criticalCount, 2);

    // the owner still sees all five, the passed ones flagged so they can move the date
    const mine = (await owner.get("/api/requests/mine?limit=10")).body.data as Array<{ recipientName: string; datePassed: boolean }>;
    assert.equal(mine.length, 5);
    assert.deepEqual(mine.filter((r) => r.datePassed).map((r) => r.recipientName).sort(), ["today-early", "yesterday"]);
    // a closed request is never "passed", and the details page carries the flag too
    const doneId = await api.addRequest(owner, { status: "done", donationDate: addDays(today, -5) });
    assert.equal((await owner.get(`/api/requests/${doneId}`)).body.data.datePassed, false);
    const oldId = (await api.requests.findOne({ recipientName: "yesterday" }))!._id.toHexString();
    assert.equal((await owner.get(`/api/requests/${oldId}`)).body.data.datePassed, true);
  });
});

describe("stats band", () => {
  test("totals, 6 month series, breakdowns and covered districts", async () => {
    const { addDays, addMonths, dhakaDate, dhakaDayStart } = await import("../src/app/utils/dates.js");
    await api.requests.deleteMany({});
    await api.users.deleteMany({});
    const today = dhakaDate();
    const month = today.slice(0, 7);
    const inMonth = (back: number) => new Date(dhakaDayStart(`${addMonths(month, -back)}-01`).getTime() + 12 * 36e5);

    const a = await api.as("donor", { createdAt: inMonth(0), bloodGroup: "O+", districtId: "47" });
    await api.as("donor", { createdAt: inMonth(2), bloodGroup: "O+", districtId: "1" });
    await api.as("donor", { createdAt: inMonth(9), bloodGroup: "A-", districtId: "36" }); // older than 6 months
    await api.as("donor", { createdAt: inMonth(0), bloodGroup: "B+", districtId: "10", status: "blocked" });

    await api.addRequest(a, { createdAt: inMonth(0), donationDate: addDays(today, 2) });
    await api.addRequest(a, { createdAt: inMonth(1), donationDate: addDays(today, -40) }); // pending but its time passed
    await api.addRequest(a, { createdAt: inMonth(1), status: "inprogress" });
    await api.addRequest(a, {
      createdAt: inMonth(3),
      status: "done",
      statusHistory: [
        { status: "pending", at: inMonth(3), by: "x" },
        { status: "done", at: inMonth(1), by: "x" },
      ],
    });
    await api.addRequest(a, { createdAt: inMonth(4), status: "canceled" });

    const res = await api.request("GET", "/api/stats/band");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    const b = res.body.data;
    const counts = (m: Array<{ month: string; count: number }>) => m.map((x) => x.count);
    assert.equal(b.donors.monthly.length, 6);
    assert.equal(b.donors.monthly.at(-1).month, month);
    assert.equal(b.donors.monthly[0].month, addMonths(month, -5));
    assert.deepEqual(counts(b.donors.monthly), [0, 0, 0, 1, 0, 1]);
    assert.deepEqual(counts(b.requests.monthly), [0, 1, 1, 0, 2, 1]);
    assert.deepEqual(counts(b.donations.monthly), [0, 0, 0, 0, 1, 0]);
    assert.equal(b.donors.total, 3);
    assert.equal(b.donors.thisMonth, 1);
    assert.equal(b.requests.total, 5);
    assert.equal(b.requests.thisMonth, 1);
    assert.equal(b.donations.total, 1);
    assert.equal(b.donations.thisMonth, 0);
    assert.deepEqual(b.requests.byStatus, { pending: 2, inprogress: 1, done: 1, canceled: 1 });
    assert.equal(b.requests.open, 1);
    assert.deepEqual(b.donors.byGroup.map((g: { bloodGroup: string }) => g.bloodGroup), ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
    assert.deepEqual(b.donors.byGroup.find((g: { bloodGroup: string }) => g.bloodGroup === "O+"), { bloodGroup: "O+", count: 2 });
    assert.equal(b.donors.byGroup.find((g: { bloodGroup: string }) => g.bloodGroup === "B+").count, 0, "blocked left out");
    assert.deepEqual(b.districts, { covered: ["1", "36", "47"], total: 64 });
    for (const part of [b.donors, b.requests, b.donations]) assert.equal(typeof part.thisWeek, "number");
    assert.ok(Math.abs(Date.parse(b.updatedAt) - Date.now()) < 60000);
    // same donor count as /stats/public
    assert.equal((await api.request("GET", "/api/stats/public")).body.data.donors, b.donors.total);

    // the month before this one, for "vs November"
    assert.equal(b.range, "6m");
    assert.equal(b.unit, "month");
    assert.equal(b.lastMonth, addMonths(month, -1));
    assert.deepEqual([b.donors.lastMonth, b.requests.lastMonth, b.donations.lastMonth], [0, 2, 1]);
    assert.deepEqual([b.donors.rangeCount, b.requests.rangeCount, b.donations.rangeCount], [2, 5, 1]);
    // 6m series is the monthly list with key instead of month
    for (const part of [b.donors, b.requests, b.donations])
      assert.deepEqual(part.series, part.monthly.map((m: { month: string; count: number }) => ({ key: m.month, count: m.count })));
  });

  test("range=7d gives a point a day, range=all goes back to the first record", async () => {
    const { addDays, addMonths, dhakaDate, dhakaDayStart } = await import("../src/app/utils/dates.js");
    await api.requests.deleteMany({});
    await api.users.deleteMany({});
    const today = dhakaDate();
    const month = today.slice(0, 7);
    const onDay = (back: number) => new Date(dhakaDayStart(addDays(today, -back)).getTime() + 12 * 36e5);
    const oldest = new Date(dhakaDayStart(`${addMonths(month, -9)}-01`).getTime() + 12 * 36e5);

    const a = await api.as("donor", { createdAt: onDay(0) });
    await api.as("donor", { createdAt: onDay(3) });
    await api.as("donor", { createdAt: onDay(10) }); // outside the 7 days
    await api.as("donor", { createdAt: oldest });
    await api.addRequest(a, { createdAt: onDay(1) });
    await api.addRequest(a, { createdAt: onDay(1) });
    await api.addRequest(a, { createdAt: onDay(6) });
    await api.addRequest(a, {
      createdAt: onDay(5),
      status: "done",
      statusHistory: [{ status: "done", at: onDay(2), by: "x" }],
    });

    const week = (await api.request("GET", "/api/stats/band?range=7d")).body.data;
    assert.equal(week.range, "7d");
    assert.equal(week.unit, "day");
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    assert.deepEqual(week.donors.series.map((p: { key: string }) => p.key), days);
    const counts = (series: Array<{ count: number }>) => series.map((p) => p.count);
    assert.deepEqual(counts(week.donors.series), [0, 0, 0, 1, 0, 0, 1]);
    assert.deepEqual(counts(week.requests.series), [1, 1, 0, 0, 0, 2, 0]);
    assert.deepEqual(counts(week.donations.series), [0, 0, 0, 0, 1, 0, 0]);
    assert.equal(week.donors.thisWeek, 2);
    assert.equal(week.requests.thisWeek, 4);
    // totals and the 6 month list stay the same whatever the range
    assert.equal(week.donors.total, 4);
    assert.equal(week.donors.monthly.length, 6);

    const all = (await api.request("GET", "/api/stats/band?range=all")).body.data;
    assert.equal(all.unit, "month");
    assert.equal(all.donors.series.length, 10);
    assert.equal(all.donors.series[0].key, addMonths(month, -9));
    assert.equal(all.donors.series.at(-1).key, month);
    assert.equal(all.requests.series.length, 10, "every part uses the same months");
    assert.equal(counts(all.donors.series).reduce((n, c) => n + c, 0), 4);

    assert.deepEqual([week.donors.rangeCount, week.requests.rangeCount, week.donations.rangeCount], [2, 4, 1]);
    assert.equal(all.donors.rangeCount, 4);

    // an unknown range falls back to 6m so old links keep working
    const odd = await api.request("GET", "/api/stats/band?range=1y");
    assert.equal(odd.status, 200);
    assert.equal(odd.body.data.range, "6m");
    assert.equal(odd.body.data.donors.series.length, 6);
  });

  test("open requests and ready donors per group", async () => {
    const { addDays, dhakaDate } = await import("../src/app/utils/dates.js");
    await api.requests.deleteMany({});
    await api.users.deleteMany({});
    const today = dhakaDate();

    const a = await api.as("donor", { bloodGroup: "O-" }); // never donated -> ready
    await api.as("donor", { bloodGroup: "O-", lastDonatedAt: addDays(today, -100) }); // ready again
    await api.as("donor", { bloodGroup: "O-", lastDonatedAt: addDays(today, -10) }); // resting
    await api.as("donor", { bloodGroup: "O-", available: false });
    await api.as("donor", { bloodGroup: "O-", status: "blocked" });
    await api.as("donor", { bloodGroup: "A+" });

    for (let i = 0; i < 3; i++) await api.addRequest(a, { bloodGroup: "O-", donationDate: addDays(today, 1) });
    await api.addRequest(a, { bloodGroup: "O-", donationDate: addDays(today, -2) }); // time passed
    await api.addRequest(a, { bloodGroup: "O-", donationDate: addDays(today, 1), status: "inprogress" });
    await api.addRequest(a, { bloodGroup: "A+", donationDate: today, donationTime: "" }); // counts till the day ends

    const res = await api.request("GET", "/api/stats/band");
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    const b = res.body.data;
    const of = (list: Array<{ bloodGroup: string; count: number }>) => Object.fromEntries(list.map((g) => [g.bloodGroup, g.count]));
    const order = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
    assert.deepEqual(b.requests.openByGroup.map((g: { bloodGroup: string }) => g.bloodGroup), order);
    assert.deepEqual(b.donors.availableByGroup.map((g: { bloodGroup: string }) => g.bloodGroup), order);
    assert.deepEqual(of(b.requests.openByGroup), { "A+": 1, "A-": 0, "B+": 0, "B-": 0, "AB+": 0, "AB-": 0, "O+": 0, "O-": 3 });
    const sum = (list: Array<{ count: number }>) => list.reduce((n, g) => n + g.count, 0);
    assert.equal(sum(b.requests.openByGroup), b.requests.open);
    // unavailable, resting and blocked donors are left out, byGroup still has everyone not blocked
    assert.deepEqual(of(b.donors.availableByGroup), { "A+": 1, "A-": 0, "B+": 0, "B-": 0, "AB+": 0, "AB-": 0, "O+": 0, "O-": 2 });
    assert.equal(of(b.donors.byGroup)["O-"], 4);
    // the same for every range
    const week = (await api.request("GET", "/api/stats/band?range=7d")).body.data;
    assert.deepEqual(week.requests.openByGroup, b.requests.openByGroup);
    assert.deepEqual(week.donors.availableByGroup, b.donors.availableByGroup);
  });

  test("/stats/public keeps its fields", async () => {
    const { data } = (await api.request("GET", "/api/stats/public")).body;
    assert.deepEqual(Object.keys(data).sort(), ["districtsCovered", "done", "donors", "requests"]);
  });
});
