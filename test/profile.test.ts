import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

const today = dhakaDate();
const HOUR = 36e5;

describe("availability", () => {
  test("on by default, old users read as available, can be switched alone", async () => {
    const donor = await api.as("donor");
    assert.equal((await donor.get("/api/users/me")).body.data.available, true);
    await api.users.updateOne({ _id: donor._id }, { $unset: { available: "" } });
    assert.equal((await donor.get("/api/users/me")).body.data.available, true);

    const off = await donor.patch("/api/users/me", { available: false });
    assert.equal(off.status, 200);
    assert.equal(off.body.data.available, false);
    assert.equal(off.body.data.name, donor.doc.name, "nothing else changed");
    assert.equal((await donor.patch("/api/users/me", { available: "no" })).status, 400);
  });

  test("search: available and eligible, then resting, then not available", async () => {
    await api.users.deleteMany({});
    await api.as("donor", { name: "Zara Ready", bloodGroup: "AB+" });
    await api.as("donor", { name: "Adnan Off", bloodGroup: "AB+", available: false });
    await api.as("donor", { name: "Bithi Resting", bloodGroup: "AB+", lastDonatedAt: addDays(today, -10) });
    await api.as("donor", { name: "Arif Ready", bloodGroup: "AB+" });
    await api.as("donor", { name: "Babu Off Resting", bloodGroup: "AB+", available: false, lastDonatedAt: addDays(today, -5) });

    const { data } = (await api.request("GET", `/api/donors/search?bloodGroup=${encodeURIComponent("AB+")}`)).body;
    assert.deepEqual(
      data.map((d: { name: string; available: boolean; eligible: boolean }) => [d.name, d.available, d.eligible]),
      [
        ["Arif Ready", true, true],
        ["Zara Ready", true, true],
        ["Bithi Resting", true, false],
        ["Adnan Off", false, true],
        ["Babu Off Resting", false, false],
      ],
    );
  });
});

describe("profile numbers", () => {
  test("requests created, donations done and member since", async () => {
    const joined = new Date("2026-06-15T04:00:00Z");
    const me = await api.as("donor", { createdAt: joined });
    const other = await api.as("donor");
    await api.addRequest(me);
    await api.addRequest(me, { status: "done" });
    await api.addRequest(other, { status: "done", donor: { id: me.id, name: "x", email: "x@x.x" } });
    await api.addRequest(other, { status: "inprogress", donor: { id: me.id, name: "x", email: "x@x.x" } });

    const { data } = (await me.get("/api/users/me")).body;
    assert.equal(data.requestsCreated, 2);
    assert.equal(data.donationsCount, 1);
    assert.equal(data.memberSince, joined.toISOString());
  });
});

describe("my donations", () => {
  test("only my inprogress and done ones, newest first, with accepted and completed times", async () => {
    const me = await api.as("donor");
    const owner = await api.as("donor");
    const created = new Date(Date.now() - 50 * 24 * HOUR);
    const accepted = new Date(created.getTime() + 5 * HOUR);
    const completed = new Date(created.getTime() + 48 * HOUR);
    const mine = { id: me.id, name: "Me", email: "me@x.com" };

    const doneId = await api.addRequest(owner, {
      recipientName: "Rahima Begum Khan",
      status: "done",
      urgency: "critical",
      donor: mine,
      donationDate: addDays(today, -48),
      createdAt: created,
      statusHistory: [
        { status: "pending", at: created, by: owner.id },
        { status: "inprogress", at: accepted, by: me.id },
        { status: "done", at: completed, by: owner.id },
      ],
    });
    const openId = await api.addRequest(owner, { status: "inprogress", donor: mine, donationDate: addDays(today, 2) });
    await api.addRequest(owner, { status: "canceled", donor: mine });
    await api.addRequest(owner, { status: "done", donor: { id: owner.id, name: "o", email: "o@x.com" } });
    await api.addRequest(owner);

    const res = await me.get("/api/users/me/donations");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((d: { requestId: string }) => d.requestId), [openId, doneId]);

    const done = res.body.data[1];
    assert.deepEqual(done, {
      requestId: doneId,
      donationDate: addDays(today, -48),
      donationTime: "10:30",
      hospitalName: "Dhaka Medical College Hospital",
      recipientDistrict: "Dhaka",
      recipientUpazila: "Dhamrai",
      recipientName: "Rahima Begum Khan",
      recipientFirstName: "Rahima",
      bloodGroup: "B+",
      urgency: "critical",
      status: "done",
      unitsNeeded: 1,
      confirmedByRequester: false,
      thankYouNote: null,
      archived: false,
      acceptedAt: accepted.toISOString(),
      completedAt: completed.toISOString(),
      requestCreatedAt: created.toISOString(),
    });
    assert.equal(res.body.data[0].urgency, "normal", "old requests read as normal");
    assert.equal(res.body.data[0].completedAt, null);
  });

  test("needs a login, blocked users can still read it", async () => {
    assert.equal((await api.request("GET", "/api/users/me/donations")).status, 401);
    const blocked = await api.as("donor", { status: "blocked" });
    const res = await blocked.get("/api/users/me/donations");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, []);
  });

  test("the real donate flow fills accepted and completed", async () => {
    const owner = await api.as("donor");
    const me = await api.as("donor");
    const id = await api.addRequest(owner, { donationDate: addDays(today, -1) });
    await me.post(`/api/requests/${id}/donate`);
    await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    const [row] = (await me.get("/api/users/me/donations")).body.data;
    assert.equal(row.status, "done");
    assert.ok(row.acceptedAt && row.completedAt && row.completedAt >= row.acceptedAt);
  });
});
