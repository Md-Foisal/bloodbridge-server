import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { ObjectId } from "mongodb";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());
beforeEach(async () => {
  await api.users.deleteMany({});
  await api.requests.deleteMany({});
  await api.db.collection("contactMessages").deleteMany({});
});

describe("requests you can help", () => {
  test("only open ones my blood suits, my district first, then my division, then the soonest", async () => {
    const me = await api.as("donor", { bloodGroup: "O-" });
    const other = await api.as("donor");
    const day = (n: number) => addDays(dhakaDate(), n);
    const far = await api.addRequest(other, { recipientDistrictId: "1", recipientDistrict: "Cumilla", donationDate: day(2) });
    const division = await api.addRequest(other, { recipientDistrictId: "40", donationDate: day(3), bloodGroup: "AB-" });
    const homeLater = await api.addRequest(other, { donationDate: day(9), bloodGroup: "O-" });
    const homeSoon = await api.addRequest(other, { donationDate: day(4), bloodGroup: "A+" });
    // a bag still needed on one in progress
    const partly = await api.addRequest(other, {
      status: "inprogress",
      unitsNeeded: 2,
      donors: [{ id: new ObjectId().toHexString(), name: "Someone", email: "s@test.dev", at: new Date() }],
      donationDate: day(5),
    });
    // none of these
    await api.addRequest(other, { status: "inprogress", donors: [{ id: new ObjectId().toHexString(), name: "x", email: "x@test.dev" }] });
    await api.addRequest(other, { status: "done" });
    await api.addRequest(other, { donationDate: day(-1) });
    await api.addRequest(me);
    await api.addRequest(other, { status: "inprogress", unitsNeeded: 3, donors: [{ id: me.id, name: me.doc.name, email: me.doc.email }] });

    const res = await me.get("/api/requests/for-me?limit=10");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.meta, { reason: null, nextEligibleDate: null });
    assert.deepEqual(
      res.body.data.map((r: { id: string; near: string }) => [r.id, r.near]),
      [[homeSoon, "district"], [partly, "district"], [homeLater, "district"], [division, "division"], [far, "other"]],
    );
    const row = res.body.data[1];
    assert.deepEqual([row.unitsNeeded, row.confirmedCount, row.bagsStillNeeded], [2, 1, 1]);
    assert.equal(row.requesterName, undefined);
    assert.equal((await me.get("/api/requests/for-me")).body.data.length, 3);

    // a B+ donor can't give to O- or A+ or AB-
    const bPos = await api.as("donor", { bloodGroup: "B+" });
    const seen = (await bPos.get("/api/requests/for-me?limit=10")).body.data.map((r: { id: string }) => r.id);
    assert.ok(seen.includes(partly) && seen.includes(far));
    assert.ok(![homeSoon, homeLater, division].some((id) => seen.includes(id)));
  });

  test("says why when there is nothing to show", async () => {
    const off = await api.as("donor", { available: false });
    assert.deepEqual((await off.get("/api/requests/for-me")).body, { data: [], meta: { reason: "unavailable", nextEligibleDate: null } });
    const recent = await api.as("donor", { lastDonatedAt: addDays(dhakaDate(), -10) });
    assert.deepEqual((await recent.get("/api/requests/for-me")).body.meta, { reason: "not_eligible", nextEligibleDate: addDays(dhakaDate(), 80) });
    const noGroup = await api.as("donor", { bloodGroup: undefined });
    assert.equal((await noGroup.get("/api/requests/for-me")).body.meta.reason, "no_blood_group");
    assert.equal((await api.request("GET", "/api/requests/for-me")).status, 401);
  });
});

describe("progress times", () => {
  test("done, thanked and canceled get their time, and lose it when the request moves back", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor");
    const volunteer = await api.as("volunteer");
    const id = await api.addRequest(owner);
    let r = (await owner.get(`/api/requests/${id}`)).body.data;
    assert.deepEqual([r.doneAt, r.thankedAt, r.canceledAt], [null, null, null]);

    await donor.post(`/api/requests/${id}/donate`);
    r = (await owner.get(`/api/requests/${id}`)).body.data;
    assert.ok(r.donors[0].at, "each donor has the time they confirmed");

    r = (await owner.patch(`/api/requests/${id}/status`, { status: "done" })).body.data;
    assert.ok(r.doneAt);
    assert.equal(r.thankedAt, null);
    r = (await owner.post(`/api/requests/${id}/confirm`, { note: "Thank you so much" })).body.data;
    assert.ok(r.thankedAt);

    r = (await volunteer.patch(`/api/requests/${id}/status`, { status: "canceled" })).body.data;
    assert.deepEqual([r.doneAt, r.thankedAt, Boolean(r.canceledAt)], [null, null, true]);
    const saved = await api.requests.findOne({ _id: new ObjectId(id) });
    assert.deepEqual([saved!.doneAt, saved!.thankedAt], [undefined, undefined]);

    r = (await volunteer.patch(`/api/requests/${id}/status`, { status: "pending" })).body.data;
    assert.equal(r.canceledAt, null);
  });

  test("a thank-you note with done sets both times, old requests fall back to the status history", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor");
    const id = await api.addRequest(owner);
    await donor.post(`/api/requests/${id}/donate`);
    const r = (await owner.patch(`/api/requests/${id}/status`, { status: "done", note: "Thanks" })).body.data;
    assert.equal(r.doneAt, r.thankedAt);

    const at = new Date("2026-11-02T08:00:00Z");
    const old = await api.addRequest(owner, {
      status: "done",
      donationDate: "2026-11-02",
      statusHistory: [{ status: "done", at, by: owner.id }],
    });
    assert.equal((await owner.get(`/api/requests/${old}`)).body.data.doneAt, at.toISOString());
  });
});

describe("report a request", () => {
  test("goes to the admin inbox as a report, once per person, never for my own", async () => {
    const owner = await api.as("donor");
    const reporter = await api.as("donor", { name: "Careful Reader" });
    const admin = await api.as("admin");
    const id = await api.addRequest(owner);

    const res = await reporter.post(`/api/requests/${id}/report`, { reason: "money", note: "Asked me to send money first" });
    assert.deepEqual([res.status, res.body.data], [201, { requestId: id, reason: "money" }]);
    const again = await reporter.post(`/api/requests/${id}/report`, { reason: "fake" });
    assert.deepEqual([again.status, again.body.code], [409, "ALREADY_REPORTED"]);
    assert.equal((await owner.post(`/api/requests/${id}/report`, { reason: "fake" })).body.code, "OWN_REQUEST");
    assert.equal((await reporter.post(`/api/requests/${id}/report`, { reason: "spam" })).status, 400);
    assert.equal((await reporter.post(`/api/requests/${id}/report`, { reason: "other", note: "x".repeat(301) })).status, 400);
    assert.equal((await reporter.post(`/api/requests/${new ObjectId()}/report`, { reason: "other" })).status, 404);
    assert.equal((await api.request("POST", `/api/requests/${id}/report`, { body: { reason: "fake" } })).status, 401);

    const inbox = await admin.get("/api/contact");
    const msg = inbox.body.data[0];
    assert.deepEqual(
      [msg.topic, msg.reason, msg.requestId, msg.reporterId, msg.name, msg.status],
      ["report", "money", id, reporter.id, "Careful Reader", "new"],
    );
    assert.match(msg.message, /Asking for money[\s\S]*Asked me to send money first/);
    assert.equal((await (await api.as("volunteer")).get("/api/contact")).status, 403);
  });

  test("the public contact form can't send a report", async () => {
    const res = await api.request("POST", "/api/contact", {
      body: { name: "Someone", email: "someone@test.dev", topic: "report", message: "This is a long enough message." },
    });
    assert.equal(res.status, 400);
  });
});

describe("requester photo", () => {
  test("details and the logged-in lists carry the requester's current photo, the public list does not", async () => {
    const owner = await api.as("donor", { image: "https://i.ibb.co/old.jpg" });
    const admin = await api.as("admin");
    const stranger = await api.as("donor");
    const id = await api.addRequest(owner);
    await api.users.updateOne({ _id: owner._id }, { $set: { image: "https://i.ibb.co/new.jpg" } });

    assert.equal((await stranger.get(`/api/requests/${id}`)).body.data.requesterImage, "https://i.ibb.co/new.jpg");
    assert.equal((await owner.get("/api/requests/mine")).body.data[0].requesterImage, "https://i.ibb.co/new.jpg");
    assert.equal((await owner.get("/api/requests/mine/recent")).body.data[0].requesterImage, "https://i.ibb.co/new.jpg");
    assert.equal((await admin.get("/api/requests")).body.data[0].requesterImage, "https://i.ibb.co/new.jpg");
    assert.equal((await api.request("GET", "/api/requests/pending")).body.data[0].requesterImage, undefined);

    await api.users.updateOne({ _id: owner._id }, { $set: { image: null } });
    assert.equal((await stranger.get(`/api/requests/${id}`)).body.data.requesterImage, null);
  });
});
