import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { addDays, dhakaDate, dhakaDayStart } from "../src/app/utils/dates.js";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

describe("stats", () => {
  test("public numbers for the home page", async () => {
    const owner = await api.as("donor", { districtId: "47" });
    await api.as("donor", { districtId: "1", status: "blocked" });
    await api.addRequest(owner, { recipientDistrictId: "10" });
    await api.addRequest(owner, { status: "done" });

    const res = await api.request("GET", "/api/stats/public");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, { donors: 1, requests: 2, done: 1, districtsCovered: 3 });
  });

  test("dashboard has totals and full daily, weekly and monthly series", async () => {
    await api.requests.deleteMany({});
    await api.users.deleteMany({});
    const admin = await api.as("admin");
    await api.as("volunteer");
    const donor = await api.as("donor");
    await api.as("donor");

    const today = dhakaDate();
    // 9 in the morning dhaka time, today and 3 days ago, plus one 200 days back (outside every series)
    const at = (daysAgo: number) => new Date(dhakaDayStart(addDays(today, -daysAgo)).getTime() + 9 * 3600e3);
    await api.addRequest(donor, { createdAt: at(0), status: "pending", bloodGroup: "A+" });
    await api.addRequest(donor, { createdAt: at(0), status: "done", bloodGroup: "A+" });
    await api.addRequest(donor, { createdAt: at(3), status: "inprogress", bloodGroup: "O-" });
    await api.addRequest(donor, { createdAt: at(200), status: "canceled", bloodGroup: "B+" });
    await api.db.collection("fundings").insertMany([
      { amount: 500, status: "paid", tranId: "A" },
      { amount: 1200, status: "paid", tranId: "B" },
      { amount: 9000, status: "failed", tranId: "C" },
    ]);

    const res = await admin.get("/api/stats/dashboard");
    assert.equal(res.status, 200);
    const s = res.body.data;
    assert.equal(s.totalDonors, 2);
    assert.equal(s.totalUsers, 4);
    assert.equal(s.totalFunding, 1700);
    assert.equal(s.totalRequests, 4);
    assert.deepEqual(s.byStatus, [
      { status: "pending", count: 1 },
      { status: "inprogress", count: 1 },
      { status: "done", count: 1 },
      { status: "canceled", count: 1 },
    ]);
    assert.equal(s.bloodGroups.length, 8);
    assert.deepEqual(s.bloodGroups.find((b: { bloodGroup: string }) => b.bloodGroup === "A+"), { bloodGroup: "A+", count: 2 });

    assert.equal(s.daily.length, 14);
    assert.deepEqual(s.daily.at(-1), { date: today, count: 2 });
    assert.deepEqual(s.daily.at(-4), { date: addDays(today, -3), count: 1 });
    assert.equal(s.daily.reduce((n: number, d: { count: number }) => n + d.count, 0), 3);

    assert.equal(s.weekly.length, 8);
    assert.ok(s.weekly.every((w: { week: string }) => new Date(`${w.week}T00:00:00Z`).getUTCDay() === 1), "weeks start on monday");
    assert.equal(s.weekly.reduce((n: number, w: { count: number }) => n + w.count, 0), 3);

    assert.equal(s.monthly.length, 6);
    assert.equal(s.monthly.at(-1).month, today.slice(0, 7));
    assert.equal(s.monthly.reduce((n: number, m: { count: number }) => n + m.count, 0), 3);
  });
});
