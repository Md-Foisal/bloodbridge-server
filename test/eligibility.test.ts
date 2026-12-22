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

describe("next eligible date", () => {
  test("never donated: eligible now, no next date, zero donations", async () => {
    const donor = await api.as("donor");
    const { data } = (await donor.get("/api/users/me")).body;
    assert.equal(data.lastDonatedAt, null);
    assert.equal(data.nextEligibleAt, null);
    assert.equal(data.eligible, true);
    assert.equal(data.donationsCount, 0);
  });

  test("set on the profile: next date is 90 days later, null clears it, future is refused", async () => {
    const donor = await api.as("donor");
    const last = addDays(today, -30);
    const res = await donor.patch("/api/users/me", { lastDonatedAt: last });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.lastDonatedAt, last);
    assert.equal(res.body.data.nextEligibleAt, addDays(last, 90));
    assert.equal(res.body.data.eligible, false);

    const old = addDays(today, -90);
    assert.equal((await donor.patch("/api/users/me", { lastDonatedAt: old })).body.data.eligible, true);

    const cleared = await donor.patch("/api/users/me", { lastDonatedAt: null });
    assert.equal(cleared.body.data.lastDonatedAt, null);
    assert.equal(cleared.body.data.eligible, true);

    assert.equal((await donor.patch("/api/users/me", { lastDonatedAt: addDays(today, 1) })).status, 400);
    assert.equal((await donor.patch("/api/users/me", { lastDonatedAt: "2026-02-30" })).status, 400);
  });

  test("a request marked done updates the donor's last donation and count", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor", { lastDonatedAt: addDays(today, -200) });
    const id = await api.addRequest(owner, { donationDate: addDays(today, -1) });
    await donor.post(`/api/requests/${id}/donate`);
    assert.equal((await owner.patch(`/api/requests/${id}/status`, { status: "done" })).status, 200);

    const { data } = (await donor.get("/api/users/me")).body;
    assert.equal(data.lastDonatedAt, addDays(today, -1));
    assert.equal(data.eligible, false);
    assert.equal(data.donationsCount, 1);
  });

  test("an older done request does not move the date back, a future date is capped at today", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor", { lastDonatedAt: addDays(today, -10) });
    const oldId = await api.addRequest(owner, { status: "inprogress", donationDate: addDays(today, -40), donor: { id: donor.id, name: "x", email: "x@x.x" } });
    await owner.patch(`/api/requests/${oldId}/status`, { status: "done" });
    assert.equal((await api.users.findOne({ _id: donor._id }))?.lastDonatedAt, addDays(today, -10));

    const earlyId = await api.addRequest(owner, { status: "inprogress", donationDate: addDays(today, 3), donor: { id: donor.id, name: "x", email: "x@x.x" } });
    const volunteer = await api.as("volunteer");
    await volunteer.patch(`/api/requests/${earlyId}/status`, { status: "done" });
    assert.equal((await api.users.findOne({ _id: donor._id }))?.lastDonatedAt, today);
  });

  test("search shows everyone, those who can donate first", async () => {
    await api.users.deleteMany({});
    await api.as("donor", { name: "Aaron Rested", bloodGroup: "A-", lastDonatedAt: addDays(today, -20) });
    await api.as("donor", { name: "Bina Never", bloodGroup: "A-" });
    await api.as("donor", { name: "Chandra Long Ago", bloodGroup: "A-", lastDonatedAt: addDays(today, -120) });

    const { data } = (await api.request("GET", "/api/donors/search?bloodGroup=A-")).body;
    assert.deepEqual(
      data.map((d: { name: string; eligible: boolean; nextEligibleAt: string | null }) => [d.name, d.eligible, d.nextEligibleAt]),
      [
        ["Bina Never", true, null],
        ["Chandra Long Ago", true, null],
        ["Aaron Rested", false, addDays(today, 70)],
      ],
    );
  });
});

describe("readable dates", () => {
  test("12 hour clock with midnight and noon", async () => {
    const { readableDateTime } = await import("../src/app/utils/dates.js");
    assert.equal(readableDateTime("2026-12-31", "17:00"), "31 Dec 2026 at 5:00 PM");
    assert.equal(readableDateTime("2027-01-05", "00:30"), "5 Jan 2027 at 12:30 AM");
    assert.equal(readableDateTime("2027-03-09", "12:05"), "9 Mar 2027 at 12:05 PM");
    assert.equal(readableDateTime("2027-03-09"), "9 Mar 2027");
  });
});
