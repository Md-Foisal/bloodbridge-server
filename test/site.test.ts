import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { RequestStatus } from "../src/app/utils/constants.js";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());
beforeEach(async () => {
  await api.requests.deleteMany({});
});

type Row = { recipientName: string };
const names = (rows: Row[]) => rows.map((r) => r.recipientName);

describe("public pending list: sort and counts", () => {
  test("sort=urgent (default), soonest and newest, with the header counts", async () => {
    const today = dhakaDate();
    const owner = await api.as("donor");
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
    await api.addRequest(owner, { recipientName: "normal-soon", donationDate: addDays(today, 1), createdAt: at(30) });
    await api.addRequest(owner, { recipientName: "critical-later", urgency: "critical", donationDate: addDays(today, 5), createdAt: at(20) });
    await api.addRequest(owner, { recipientName: "urgent-mid", urgency: "urgent", donationDate: addDays(today, 3), createdAt: at(10) });
    await api.addRequest(owner, { recipientName: "critical-o", urgency: "critical", bloodGroup: "O-", donationDate: addDays(today, 2), createdAt: at(5) });
    await api.addRequest(owner, { recipientName: "passed", urgency: "critical", donationDate: addDays(today, -3), createdAt: at(1) });

    const get = (q: string) => api.request("GET", `/api/requests/pending${q}`);
    const plain = await get("");
    // the passed one is gone from the public list
    assert.deepEqual(names(plain.body.data), ["critical-o", "critical-later", "urgent-mid", "normal-soon"]);
    assert.deepEqual(names((await get("?sort=urgent&current=true")).body.data), ["critical-o", "critical-later", "urgent-mid", "normal-soon"]);
    assert.deepEqual(names((await get("?sort=soonest&current=true")).body.data), ["normal-soon", "critical-o", "urgent-mid", "critical-later"]);
    assert.deepEqual(names((await get("?sort=newest")).body.data), ["critical-o", "urgent-mid", "critical-later", "normal-soon"]);
    assert.deepEqual(names((await get("?sort=oldest")).body.data), names(plain.body.data), "unknown sort falls back");

    // counts are open right now (time still ahead), no matter the page or urgency filter
    assert.deepEqual(plain.body.meta.counts, { open: 4, critical: 2, urgent: 1 });
    assert.deepEqual((await get("?urgency=normal&limit=1")).body.meta.counts, { open: 4, critical: 2, urgent: 1 });
    // but they follow the blood group and district filters
    assert.deepEqual((await get("?bloodGroup=O-")).body.meta.counts, { open: 1, critical: 1, urgent: 0 });
    assert.deepEqual((await get("?districtId=1")).body.meta.counts, { open: 0, critical: 0, urgent: 0 });
    // the filters themselves still work together with a sort
    assert.deepEqual(names((await get("?urgency=critical&sort=soonest&current=true")).body.data), ["critical-o", "critical-later"]);
  });
});

describe("public pending list keeps people's details private", () => {
  test("only the card fields, never requester, address, message, donor or history", async () => {
    const owner = await api.as("donor");
    await api.addRequest(owner, {
      recipientName: "private-check",
      urgency: "critical",
      donor: { id: "x", name: "Someone", email: "someone@test.dev" },
    });
    const allowed = [
      "_id", "recipientName", "recipientDistrictId", "recipientDistrict", "recipientUpazilaId", "recipientUpazila",
      "hospitalName", "bloodGroup", "donationDate", "donationTime", "urgency", "status", "createdAt",
    ].sort();
    for (const q of ["", "?current=true", "?sort=newest", "?sort=soonest&urgency=critical"]) {
      const res = await api.request("GET", `/api/requests/pending${q}`);
      const row = res.body.data[0];
      assert.equal(row.recipientName, "private-check", q);
      assert.deepEqual(Object.keys(row).sort(), allowed, q);
      const raw = JSON.stringify(res.body);
      for (const secret of [owner.doc.email, owner.doc.name, "Secretariat Rd", "Needs two bags", "someone@test.dev"])
        assert.ok(!raw.includes(secret), `${q} leaks ${secret}`);
    }
    // the login only details page still has everything
    const id = (await api.request("GET", "/api/requests/pending")).body.data[0]._id;
    const full = (await owner.get(`/api/requests/${id}`)).body.data;
    assert.equal(full.requesterEmail, owner.doc.email);
    assert.equal(full.fullAddress, "Secretariat Rd, Dhaka");
    assert.ok(full.requestMessage);
  });
});

describe("details page: who sees the donor", () => {
  test("requester, the donor, volunteers and admins see donor name and email, other members don't", async () => {
    const owner = await api.as("donor");
    const helper = await api.as("donor");
    const stranger = await api.as("donor");
    const id = await api.addRequest(owner, {
      status: "inprogress",
      donor: { id: helper.id, name: helper.doc.name, email: helper.doc.email },
    });
    for (const who of [owner, helper, await api.as("volunteer"), await api.as("admin")]) {
      const data = (await who.get(`/api/requests/${id}`)).body.data;
      assert.deepEqual(data.donor, { id: helper.id, name: helper.doc.name, email: helper.doc.email }, who.doc.role);
    }
    const res = await stranger.get(`/api/requests/${id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.donor, undefined);
    assert.ok(!JSON.stringify(res.body).includes(helper.doc.email));
    // the creation info, requester included, stays for every member
    assert.equal(res.body.data.requesterEmail, owner.doc.email);
    assert.equal(res.body.data.requesterName, owner.doc.name);
    assert.ok(res.body.data.fullAddress && res.body.data.requestMessage);
  });
});

describe("volunteer overview", () => {
  test("needs today, what I handled and the queue", async () => {
    const today = dhakaDate();
    const volunteer = await api.as("volunteer");
    const other = await api.as("volunteer");
    const owner = await api.as("donor");
    const by = (who: { id: string }, status: RequestStatus, at = new Date()) => ({ status, at, by: who.id });

    await api.addRequest(owner, { recipientName: "critical-far", urgency: "critical", donationDate: addDays(today, 6) });
    await api.addRequest(owner, { recipientName: "normal-tomorrow", donationDate: addDays(today, 1) });
    await api.addRequest(owner, { recipientName: "normal-later", donationDate: addDays(today, 4) });
    await api.addRequest(owner, { recipientName: "critical-passed", urgency: "critical", donationDate: addDays(today, -1) });
    // handled by me: one done, one canceled long ago; one by someone else; my own request does not count
    await api.addRequest(owner, {
      recipientName: "mine-done",
      status: "done",
      statusHistory: [by(owner, "pending"), by(volunteer, "inprogress"), by(volunteer, "done")],
    });
    await api.addRequest(owner, {
      recipientName: "mine-canceled",
      status: "canceled",
      statusHistory: [by(owner, "pending"), by(volunteer, "canceled", new Date(Date.now() - 60 * 86_400_000))],
      updatedAt: new Date(Date.now() - 60 * 86_400_000),
    });
    await api.addRequest(owner, { recipientName: "other-done", status: "done", statusHistory: [by(other, "done")] });
    await api.addRequest(volunteer, { recipientName: "my-own", status: "canceled", statusHistory: [by(volunteer, "canceled")] });

    const res = await volunteer.get("/api/stats/volunteer");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    const o = res.body.data;
    assert.equal(o.needsToday.total, 2);
    assert.deepEqual(names(o.needsToday.requests), ["critical-far", "normal-tomorrow"]);
    assert.deepEqual(
      { total: o.handled.total, done: o.handled.done, thisMonth: o.handled.thisMonth },
      { total: 2, done: 1, thisMonth: 1 },
    );
    assert.deepEqual(names(o.handled.recent), ["mine-done", "mine-canceled"]);
    assert.equal(o.queue.total, 3);
    assert.deepEqual(names(o.queue.requests), ["normal-tomorrow", "normal-later", "critical-far"]);
    assert.equal(o.queue.requests[0].urgency, "normal");

    assert.equal((await (await api.as("admin")).get("/api/stats/volunteer")).status, 200);
    assert.equal((await owner.get("/api/stats/volunteer")).status, 403);
    assert.equal((await api.request("GET", "/api/stats/volunteer")).status, 401);
  });

  test("the dashboard map card only needs public data, a volunteer token is fine too", async () => {
    const volunteer = await api.as("volunteer");
    await api.addRequest(volunteer, { donationDate: addDays(dhakaDate(), 1) });
    for (const path of ["/api/requests/pending?page=1&limit=50&current=true", "/api/stats/public", "/api/stats/dashboard"])
      assert.equal((await volunteer.get(path)).status, 200, path);
  });
});

describe("admin dashboard", () => {
  test("peak day and average per day over the 14 days", async () => {
    const admin = await api.as("admin");
    const day = (back: number) => new Date(Date.now() - back * 86_400_000);
    for (const back of [0, 2, 2, 2, 5, 5]) await api.addRequest(admin, { createdAt: day(back) });
    await api.addRequest(admin, { createdAt: day(30) }); // outside the 14 days
    const d = (await admin.get("/api/stats/dashboard")).body.data;
    assert.deepEqual(d.peakDay, { date: dhakaDate(day(2)), count: 3 });
    assert.equal(d.averagePerDay, Math.round((6 / 14) * 10) / 10);
    assert.equal(d.daily.find((x: { date: string }) => x.date === d.peakDay.date).count, 3);
  });
});

describe("how a request moves", () => {
  test("medians and shares from the status history, updatedAt when history is missing", async () => {
    const owner = await api.as("donor");
    const base = Date.now() - 30 * 86_400_000;
    const t = (hours: number) => new Date(base + hours * 36e5);
    const step = (status: RequestStatus, hours: number) => ({ status, at: t(hours), by: owner.id });

    // empty: everything null with count 0
    let f = (await api.request("GET", "/api/stats/flow")).body.data;
    assert.deepEqual(
      [f.toDonor, f.toDone, f.doneIn24h, f.canceled],
      [{ medianMinutes: null, count: 0 }, { medianMinutes: null, count: 0 }, { share: null, count: 0 }, { share: null, count: 0 }],
    );

    // done: donor after 2, 4, 10 h; done 3, 5, 40 h after that
    for (const [toDonor, toDone] of [[2, 3], [4, 5], [10, 40]])
      await api.addRequest(owner, {
        status: "done",
        createdAt: t(0),
        statusHistory: [step("pending", 0), step("inprogress", toDonor), step("done", toDonor + toDone)],
      });
    // taken at 1 h, dropped back to pending, taken again at 26 h, done at 30 h (4 h after the second take)
    await api.addRequest(owner, {
      status: "done",
      createdAt: t(0),
      statusHistory: [step("pending", 0), step("inprogress", 1), step("pending", 20), step("inprogress", 26), step("done", 30)],
    });
    // old one without history: done at updatedAt, 12 h after posting
    await api.addRequest(owner, { status: "done", createdAt: t(0), updatedAt: t(12), statusHistory: [] });
    // two canceled, one in progress (donor after 8 h), pending ones never count
    await api.addRequest(owner, { status: "canceled", createdAt: t(0), statusHistory: [step("pending", 0), step("canceled", 5)] });
    await api.addRequest(owner, { status: "canceled", createdAt: t(0), statusHistory: [step("pending", 0), step("inprogress", 3), step("canceled", 9)] });
    await api.addRequest(owner, { status: "inprogress", createdAt: t(0), statusHistory: [step("pending", 0), step("inprogress", 8)] });
    await api.addRequest(owner, { createdAt: t(0) });
    // older than 180 days: left out
    const old = new Date(Date.now() - 200 * 86_400_000);
    await api.addRequest(owner, { status: "canceled", createdAt: old, statusHistory: [{ status: "canceled", at: old, by: owner.id }] });

    const res = await api.request("GET", "/api/stats/flow");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    f = res.body.data;
    // waits for a donor: 2, 4, 10, 1, 3, 8 h -> median 3.5 h
    assert.deepEqual(f.toDonor, { medianMinutes: 210, count: 6 });
    // in progress to done: 3, 5, 40, 4 h -> median 4.5 h (the one without history has no in progress time)
    assert.deepEqual(f.toDone, { medianMinutes: 270, count: 4 });
    // posted to done: 5, 9, 50, 30, 12 h -> 3 of 5 within 24 h
    assert.deepEqual(f.doneIn24h, { share: 0.6, count: 5 });
    assert.deepEqual(f.canceled, { share: Math.round((2 / 7) * 100) / 100, count: 7 });
    assert.ok(Date.parse(f.updatedAt));
    const raw = JSON.stringify(res.body);
    assert.ok(!raw.includes(owner.doc.email) && !raw.includes(owner.doc.name) && !raw.includes(owner.id), "no ids, names or emails");
  });
});

describe("friendly error messages", () => {
  test("validation sends the field message alone, same status uses a readable label", async () => {
    const donor = await api.as("donor");
    const res = await donor.post("/api/contact", {});
    // one public form and one logged in form
    const bad = await donor.patch("/api/users/me", { name: "" });
    for (const r of [res, bad]) {
      assert.equal(r.status, 400);
      assert.doesNotMatch(r.body.message, /Validation failed/);
      assert.equal(r.body.code, "VALIDATION_ERROR");
      assert.equal(r.body.message, r.body.errors[0].message);
    }

    const admin = await api.as("admin");
    const id = await api.addRequest(donor, { status: "inprogress" });
    const same = await admin.patch(`/api/requests/${id}/status`, { status: "inprogress" });
    assert.equal(same.status, 409);
    assert.equal(same.body.message, "This request is already in progress");
  });
});

describe("districts helped lately", () => {
  test("in progress or done in the last 48 h, by district, nothing personal", async () => {
    const owner = await api.as("donor");
    const h = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 36e5);
    const step = (status: RequestStatus, hoursAgo: number) => ({ status, at: h(hoursAgo), by: owner.id });
    // Dhaka (47): one got a donor 2 h ago, one was done 10 h ago after a donor 30 h ago
    await api.addRequest(owner, { recipientDistrictId: "47", status: "inprogress", statusHistory: [step("pending", 20), step("inprogress", 2)] });
    await api.addRequest(owner, { recipientDistrictId: "47", status: "done", statusHistory: [step("inprogress", 30), step("done", 10)] });
    // Sylhet (36): done 40 h ago
    await api.addRequest(owner, { recipientDistrictId: "36", recipientDistrict: "Sylhet", status: "done", statusHistory: [step("done", 40)] });
    // left out: too old, taken but back to pending, taken then canceled, still pending
    await api.addRequest(owner, { recipientDistrictId: "1", status: "done", statusHistory: [step("done", 60)] });
    await api.addRequest(owner, { recipientDistrictId: "2", status: "pending", statusHistory: [step("inprogress", 5), step("pending", 1)] });
    await api.addRequest(owner, { recipientDistrictId: "3", status: "canceled", statusHistory: [step("inprogress", 5), step("canceled", 1)] });
    await api.addRequest(owner, { recipientDistrictId: "4" });

    const res = await api.request("GET", "/api/stats/helped");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    const rows = res.body.data as Array<{ districtId: string; count: number; lastAt: string }>;
    assert.deepEqual(rows.map((r) => [r.districtId, r.count]), [["47", 2], ["36", 1]]);
    assert.ok(Math.abs(Date.parse(rows[0].lastAt) - h(2).getTime()) < 1000);
    assert.deepEqual(Object.keys(rows[0]).sort(), ["count", "districtId", "lastAt"]);
    assert.ok(!JSON.stringify(res.body).includes(owner.doc.email));

    // a shorter window, and a bad value falls back to 48
    assert.deepEqual((await api.request("GET", "/api/stats/helped?hours=12")).body.data.map((r: { districtId: string; count: number }) => [r.districtId, r.count]), [["47", 2]]);
    assert.equal((await api.request("GET", "/api/stats/helped?hours=abc")).body.data.length, 2);

    // the map's short form: ids only
    const m = await api.request("GET", "/api/stats/matched");
    assert.equal(m.status, 200);
    assert.equal(m.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.deepEqual(Object.keys(m.body.data).sort(), ["districtIds", "hours", "updatedAt"]);
    assert.deepEqual([m.body.data.districtIds, m.body.data.hours], [["47", "36"], 48]);
    assert.deepEqual((await api.request("GET", "/api/stats/matched?hours=12")).body.data.districtIds, ["47"]);
    // clamped to 1-168
    assert.equal((await api.request("GET", "/api/stats/matched?hours=500")).body.data.hours, 168);
    assert.equal((await api.request("GET", "/api/stats/matched?hours=0")).body.data.hours, 1);
  });
});

describe("status counts in list meta", () => {
  test("all requests and all users carry chip counts that ignore status, urgency and role filters", async () => {
    const admin = await api.as("admin");
    const owner = await api.as("donor");
    await api.addRequest(owner, { status: "pending", bloodGroup: "O-" });
    await api.addRequest(owner, { status: "pending", bloodGroup: "A+" });
    await api.addRequest(owner, { status: "done", bloodGroup: "O-" });
    await api.addRequest(owner, { status: "canceled", bloodGroup: "O-", urgency: "critical" });

    const every = { all: 4, pending: 2, inprogress: 0, done: 1, canceled: 1 };
    const all = await admin.get("/api/requests?status=done&limit=1");
    assert.equal(all.body.meta.total, 1);
    assert.deepEqual(all.body.meta.counts, every);
    assert.deepEqual((await admin.get("/api/requests?urgency=critical")).body.meta.counts, every);
    assert.equal((await admin.get("/api/requests?urgency=critical")).body.meta.total, 1);
    // the scope (blood group here) still applies
    assert.deepEqual((await admin.get("/api/requests?bloodGroup=O-")).body.meta.counts, { all: 3, pending: 1, inprogress: 0, done: 1, canceled: 1 });
    // empty list, counts still there
    const none = await admin.get("/api/requests?search=nobody-here");
    assert.deepEqual([none.body.data, none.body.meta.counts], [[], { all: 0, pending: 0, inprogress: 0, done: 0, canceled: 0 }]);

    await api.users.deleteMany({ _id: { $nin: [admin._id, owner._id] } });
    await api.as("volunteer", { name: "Vera Volunteer" });
    await api.as("donor", { name: "Bob Blocked", status: "blocked" });
    await api.as("donor", { name: "Old Account", status: undefined, role: undefined as never });
    const everyone = { all: 5, active: 4, blocked: 1, donor: 3, volunteer: 1, admin: 1 };
    for (const q of ["", "?status=blocked", "?role=volunteer", "?search=bob", "?search=nobody&page=3"]) {
      assert.deepEqual((await admin.get(`/api/admin/users${q}`)).body.meta.counts, everyone, q);
    }
    assert.equal((await admin.get("/api/admin/users?status=blocked")).body.meta.total, 1);
  });
});
