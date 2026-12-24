import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import type { ObjectId } from "mongodb";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";
import { mailTransport } from "../src/app/utils/mailer.js";
import { newRequest, startApi, type Api } from "./setup.js";

let api: Api;
const realSend = mailTransport.send;
before(async () => {
  api = await startApi();
});
after(() => api.stop());
beforeEach(async () => {
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.CRON_SECRET;
  mailTransport.send = realSend;
  await api.users.deleteMany({});
  await api.requests.deleteMany({});
  await api.db.collection("notifications").deleteMany({});
});

const notes = (userId: ObjectId) =>
  api.db.collection<{ userId: ObjectId; type: string; title: string; body: string }>("notifications").find({ userId }).sort({ _id: 1 }).toArray();

describe("donate warnings", () => {
  test("a resting donor or an unsuitable group still gets through, with a warning to show", async () => {
    const owner = await api.as("donor");
    const resting = await api.as("donor", { bloodGroup: "B+", lastDonatedAt: addDays(dhakaDate(), -30) });
    const id = await api.addRequest(owner, { bloodGroup: "O+" });

    // the details page tells them before they press Donate, the owner gets no warnings
    const before = (await resting.get(`/api/requests/${id}`)).body.data.warnings;
    assert.deepEqual(before.map((w: { code: string }) => w.code), ["NOT_ELIGIBLE", "NOT_COMPATIBLE"]);
    assert.match(before[0].message, /Doctors advise waiting until \d+ \w+ \d{4}/);
    assert.equal(before[1].message, "A O+ patient usually needs O+, O-. Your group is B+");
    assert.equal((await owner.get(`/api/requests/${id}`)).body.data.warnings, undefined);

    // the brief's flow is never blocked: pending -> inprogress
    const r = await resting.post(`/api/requests/${id}/donate`);
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.data.status, r.body.data.donor.email], ["inprogress", resting.doc.email]);
    assert.equal(r.body.data.warnings.length, 2);
    assert.equal((await resting.post(`/api/requests/${id}/donate`)).body.code, "ALREADY_DONOR");

    // a rested, suitable donor gets no warnings
    const fine = await api.as("donor", { bloodGroup: "O-", lastDonatedAt: addDays(dhakaDate(), -90) });
    const other = await api.addRequest(owner, { bloodGroup: "O+" });
    assert.deepEqual((await fine.post(`/api/requests/${other}/donate`)).body.data.warnings, []);
  });
});

describe("more than one bag", () => {
  test("donors add up until the bags are covered, then it is inprogress, and done counts for all", async () => {
    const owner = await api.as("donor");
    const res = await owner.post("/api/requests", newRequest({ bloodGroup: "AB+", unitsNeeded: 3 }));
    assert.equal(res.body.data.unitsNeeded, 3);
    const id = res.body.data._id;
    assert.equal((await owner.post("/api/requests", newRequest({ unitsNeeded: 5 }))).status, 400);

    const [a, b, c, d] = [await api.as("donor", { name: "Ann" }), await api.as("donor", { name: "Ben" }), await api.as("donor", { name: "Cal" }), await api.as("donor")];
    // the first donor moves it to inprogress like always, more can still join
    let r = await a.post(`/api/requests/${id}/donate`);
    assert.deepEqual([r.body.data.status, r.body.data.confirmedCount, r.body.data.donor.name], ["inprogress", 1, "Ann"]);
    r = await b.post(`/api/requests/${id}/donate`);
    assert.deepEqual([r.body.data.status, r.body.data.confirmedCount], ["inprogress", 2]);
    assert.equal(r.body.data.statusHistory.filter((h: { status: string }) => h.status === "inprogress").length, 1);
    r = await c.post(`/api/requests/${id}/donate`);
    assert.deepEqual([r.body.data.status, r.body.data.donors.map((x: { name: string }) => x.name), r.body.data.donor.name], ["inprogress", ["Ann", "Ben", "Cal"], "Ann"]);
    assert.equal((await d.post(`/api/requests/${id}/donate`)).body.code, "NOT_PENDING");
    assert.match((await notes(owner._id)).at(-1)!.body, /\(3 of 3 donors\)/);

    // fewer bags than donors who said yes is refused
    assert.equal((await owner.patch(`/api/requests/${id}`, { unitsNeeded: 2 })).body.code, "UNITS_TOO_LOW");

    await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    for (const who of [a, b, c]) {
      const me = (await who.get("/api/users/me")).body.data;
      assert.equal(me.donationsCount, 1, who.doc.name);
      assert.equal(me.lastDonatedAt <= dhakaDate(), true);
      assert.equal((await who.get("/api/users/me/donations")).body.data[0].unitsNeeded, 3);
      assert.equal((await who.get(`/api/requests/${id}/certificate`)).status, 200);
    }
  });
});

describe("I can't make it", () => {
  test("the donor steps back, the request opens again and the requester hears why", async () => {
    const owner = await api.as("donor", { email: "owner@t.dev" });
    const donor = await api.as("donor", { name: "Dana Donor" });
    const id = await api.addRequest(owner);
    await donor.post(`/api/requests/${id}/donate`);

    assert.equal((await owner.post(`/api/requests/${id}/withdraw`, { reason: "schedule" })).status, 403);
    assert.equal((await donor.post(`/api/requests/${id}/withdraw`, { reason: "bored" })).status, 400);
    const r = await donor.post(`/api/requests/${id}/withdraw`, { reason: "not_well" });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.data.status, r.body.data.donor, r.body.data.donors], ["pending", undefined, []]);
    assert.deepEqual(
      r.body.data.withdrawals.map((w: { name: string; reason: string }) => [w.name, w.reason]),
      [["Dana Donor", "not_well"]],
    );
    assert.equal(r.body.data.statusHistory.at(-1).status, "pending");
    const last = (await notes(owner._id)).at(-1)!;
    assert.equal(last.type, "donor_withdrew");
    assert.match(last.body, /Dana Donor isn't feeling well/);
    // they can't step back twice, and someone else can take it now
    assert.equal((await donor.post(`/api/requests/${id}/withdraw`, { reason: "other" })).status, 403);
    assert.equal((await (await api.as("donor")).post(`/api/requests/${id}/donate`)).body.data.status, "inprogress");
  });

  test("with more bags the others stay, it stays in progress and the first donor moves up", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner, { unitsNeeded: 2 });
    const a = await api.as("donor", { name: "Ann" });
    const b = await api.as("donor", { name: "Ben" });
    await a.post(`/api/requests/${id}/donate`);
    await b.post(`/api/requests/${id}/donate`);
    const r = await a.post(`/api/requests/${id}/withdraw`, { reason: "cant_travel" });
    assert.deepEqual([r.body.data.status, r.body.data.donor.name, r.body.data.confirmedCount], ["inprogress", "Ben", 1]);
    // the last one leaving opens it again
    const last = await b.post(`/api/requests/${id}/withdraw`, { reason: "other" });
    assert.deepEqual([last.body.data.status, last.body.data.donor], ["pending", undefined]);
  });
});

describe("the requester confirms", () => {
  test("marking done with a thank-you note confirms it, the donor sees the note", async () => {
    const owner = await api.as("donor", { name: "Rina Owner" });
    const donor = await api.as("donor");
    const id = await api.addRequest(owner);
    await donor.post(`/api/requests/${id}/donate`);
    assert.equal((await owner.patch(`/api/requests/${id}/status`, { status: "done", note: "x".repeat(301) })).status, 400);
    const r = await owner.patch(`/api/requests/${id}/status`, { status: "done", note: "Thank you, Abba is home now." });
    assert.deepEqual([r.body.data.confirmedByRequester, r.body.data.thankYouNote], [true, "Thank you, Abba is home now."]);
    const mine = (await donor.get("/api/users/me/donations")).body.data[0];
    assert.deepEqual([mine.confirmedByRequester, mine.thankYouNote], [true, "Thank you, Abba is home now."]);
    assert.equal((await donor.get(`/api/requests/${id}/certificate`)).body.data.confirmedByRequester, true);
    // the note only goes to people who may know the donor
    assert.equal((await (await api.as("donor")).get(`/api/requests/${id}`)).body.data.thankYouNote, undefined);
  });

  test("the table's instant Done, then a thank-you from the details page, once", async () => {
    const owner = await api.as("donor", { name: "Rina Owner" });
    const donor = await api.as("donor");
    const id = await api.addRequest(owner);
    await donor.post(`/api/requests/${id}/donate`);
    const done = await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    assert.deepEqual([done.body.data.confirmedByRequester, done.body.data.thankYouNote], [true, undefined]);
    const r = await owner.post(`/api/requests/${id}/confirm`, { note: "Thank you for coming so fast" });
    assert.deepEqual([r.status, r.body.data.thankYouNote], [200, "Thank you for coming so fast"]);
    assert.equal(r.body.data.confirmedAt, done.body.data.confirmedAt, "the confirm time stays");
    assert.equal((await notes(donor._id)).at(-1)!.type, "thank_you");
    assert.equal((await owner.post(`/api/requests/${id}/confirm`, { note: "again" })).body.code, "ALREADY_CONFIRMED");
  });

  test("done by a volunteer: the requester can still confirm and say thanks, once", async () => {
    const owner = await api.as("donor", { name: "Rina Owner" });
    const donor = await api.as("donor");
    const volunteer = await api.as("volunteer");
    const id = await api.addRequest(owner, { status: "inprogress", donor: { id: donor.id, name: "D", email: donor.doc.email } });
    await volunteer.patch(`/api/requests/${id}/status`, { status: "done" });
    assert.equal((await volunteer.post(`/api/requests/${id}/confirm`, {})).status, 403);
    const r = await owner.post(`/api/requests/${id}/confirm`, { note: "Thanks a lot" });
    assert.deepEqual([r.status, r.body.data.confirmedByRequester, r.body.data.thankYouNote], [200, true, "Thanks a lot"]);
    assert.equal((await owner.post(`/api/requests/${id}/confirm`, { note: "again" })).body.code, "ALREADY_CONFIRMED");
    const thanks = (await notes(donor._id)).at(-1)!;
    assert.deepEqual([thanks.type, thanks.title, thanks.body], ["thank_you", "Rina Owner thanked you", "Thanks a lot"]);
    const open = await api.addRequest(owner);
    assert.equal((await owner.post(`/api/requests/${open}/confirm`, {})).body.code, "NOT_DONE");
  });
});

describe("donors hear when plans change", () => {
  test("back to pending, a moved time or a delete tells the donor; a new message doesn't", async () => {
    const owner = await api.as("donor");
    const admin = await api.as("admin");
    const donor = await api.as("donor");
    const take = async () => {
      const id = await api.addRequest(owner);
      await donor.post(`/api/requests/${id}/donate`);
      return id;
    };

    const a = await take();
    await admin.patch(`/api/requests/${a}/status`, { status: "pending" });
    assert.equal((await notes(donor._id)).at(-1)!.type, "donor_released");

    const b = await take();
    const before = (await notes(donor._id)).length;
    await owner.patch(`/api/requests/${b}`, { requestMessage: "Please bring your donor card if you have one." });
    assert.equal((await notes(donor._id)).length, before);
    await owner.patch(`/api/requests/${b}`, { donationTime: "16:00" });
    const moved = (await notes(donor._id)).at(-1)!;
    assert.equal(moved.type, "request_changed");
    assert.match(moved.body, /4:00 PM/);

    await owner.delete(`/api/requests/${b}`);
    assert.equal((await notes(donor._id)).at(-1)!.title, "A request you were donating for was removed");
  });
});

describe("edit and delete in every status", () => {
  test("done and canceled can be edited and deleted again, as the brief says", async () => {
    const owner = await api.as("donor");
    const admin = await api.as("admin");
    for (const status of ["pending", "inprogress", "done", "canceled"] as const) {
      const id = await api.addRequest(owner, { status, donationDate: addDays(dhakaDate(), -3) });
      // an old date can stay as it is when something else is edited
      assert.equal((await owner.patch(`/api/requests/${id}`, { hospitalName: "Edited Hospital" })).status, 200, status);
      const byAdmin = await api.addRequest(owner, { status });
      assert.equal((await admin.delete(`/api/requests/${byAdmin}`)).status, 200, status);
      assert.equal((await owner.delete(`/api/requests/${id}`)).status, 200, status);
    }
  });

  test("a deleted finished donation leaves every list but stays with the donor", async () => {
    const owner = await api.as("donor");
    const admin = await api.as("admin");
    const donor = await api.as("donor", { name: "Kept Donor" });
    const id = await api.addRequest(owner, { recipientName: "Gone Patient" });
    await donor.post(`/api/requests/${id}/donate`);
    await owner.patch(`/api/requests/${id}/status`, { status: "done", note: "Thank you" });
    assert.equal((await owner.delete(`/api/requests/${id}`)).status, 200);

    // gone for the owner, staff and the public
    assert.equal((await owner.get("/api/requests/mine")).body.meta.counts.all, 0);
    assert.equal((await admin.get("/api/requests")).body.meta.total, 0);
    assert.equal((await owner.get(`/api/requests/${id}`)).status, 404);
    assert.equal((await admin.get(`/api/requests/${id}`)).status, 404);
    assert.equal((await api.request("GET", "/api/stats/public")).body.data.done, 0);

    // the donor keeps the donation, the count, the note and the certificate
    const me = (await donor.get("/api/users/me")).body.data;
    assert.equal(me.donationsCount, 1);
    const history = (await donor.get("/api/users/me/donations")).body.data;
    assert.deepEqual(
      history.map((h: { requestId: string; archived: boolean; thankYouNote: string }) => [h.requestId, h.archived, h.thankYouNote]),
      [[id, true, "Thank you"]],
    );
    const cert = await donor.get(`/api/requests/${id}/certificate`);
    assert.deepEqual([cert.status, cert.body.data.donorName, cert.body.data.confirmedByRequester], [200, "Kept Donor", true]);
    const page = await donor.get(`/api/requests/${id}`);
    assert.deepEqual([page.status, page.body.data.deleted, page.body.data.recipientName], [200, true, "Gone Patient"]);
    assert.equal((await (await api.as("donor")).get(`/api/requests/${id}/certificate`)).status, 404);
  });

  test("staff moving a done request back doesn't erase the donor's donation", async () => {
    const owner = await api.as("donor");
    const volunteer = await api.as("volunteer");
    const donor = await api.as("donor");
    const id = await api.addRequest(owner);
    await donor.post(`/api/requests/${id}/donate`);
    await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    const lastDonatedAt = (await donor.get("/api/users/me")).body.data.lastDonatedAt;

    await volunteer.patch(`/api/requests/${id}/status`, { status: "canceled" });
    let me = (await donor.get("/api/users/me")).body.data;
    assert.deepEqual([me.donationsCount, me.lastDonatedAt], [1, lastDonatedAt]);
    let history = (await donor.get("/api/users/me/donations")).body.data;
    assert.deepEqual(history.map((h: { status: string; archived: boolean }) => [h.status, h.archived]), [["done", true]]);
    assert.equal((await donor.get(`/api/requests/${id}/certificate`)).status, 200);

    // done again: one donation, not two
    await volunteer.patch(`/api/requests/${id}/status`, { status: "done" });
    me = (await donor.get("/api/users/me")).body.data;
    history = (await donor.get("/api/users/me/donations")).body.data;
    assert.deepEqual([me.donationsCount, history.length, history[0].archived], [1, 1, false]);
  });
});

describe("kept donations in odd paths", () => {
  test("reopened by staff and then deleted: the donor still opens it and keeps the certificate", async () => {
    const owner = await api.as("donor");
    const admin = await api.as("admin");
    const donor = await api.as("donor");
    const id = await api.addRequest(owner);
    await donor.post(`/api/requests/${id}/donate`);
    await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    await admin.patch(`/api/requests/${id}/status`, { status: "canceled" });
    await admin.delete(`/api/requests/${id}`);

    const page = await donor.get(`/api/requests/${id}`);
    assert.deepEqual([page.status, page.body.data.deleted, page.body.data.status], [200, true, "done"]);
    assert.equal((await donor.get(`/api/requests/${id}/certificate`)).status, 200);
    assert.equal((await owner.get(`/api/requests/${id}`)).status, 404);
  });

  test("reopened and done again with another donor: both donors have a certificate", async () => {
    const owner = await api.as("donor");
    const volunteer = await api.as("volunteer");
    const first = await api.as("donor", { name: "First Donor" });
    const second = await api.as("donor", { name: "Second Donor" });
    const id = await api.addRequest(owner);
    await first.post(`/api/requests/${id}/donate`);
    await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    await volunteer.patch(`/api/requests/${id}/status`, { status: "pending" });
    await second.post(`/api/requests/${id}/donate`);
    await owner.patch(`/api/requests/${id}/status`, { status: "done" });

    const a = await first.get(`/api/requests/${id}/certificate`);
    const b = await second.get(`/api/requests/${id}/certificate`);
    assert.deepEqual([a.status, a.body.data.donorName, b.status, b.body.data.donorName], [200, "First Donor", 200, "Second Donor"]);
    assert.equal((await first.get("/api/users/me")).body.data.donationsCount, 1);
    assert.equal((await (await api.as("donor")).get(`/api/requests/${id}/certificate`)).status, 403);
  });
});

describe("no time in the past", () => {
  test("today with a time that has gone is refused on create and edit", async () => {
    const { dhakaTime } = await import("../src/app/utils/dates.js");
    const owner = await api.as("donor");
    const today = dhakaDate();
    // 00:00 has always passed (unless the test runs in the first minute of the day in dhaka)
    if (dhakaTime() === "00:00") return;
    const early = await owner.post("/api/requests", newRequest({ donationDate: today, donationTime: "00:00" }));
    assert.deepEqual([early.status, early.body.message], [400, "Pick a time later than now"]);
    if (dhakaTime() < "23:59") assert.equal((await owner.post("/api/requests", newRequest({ donationDate: today, donationTime: "23:59" }))).status, 201);

    const id = await api.addRequest(owner);
    assert.equal((await owner.patch(`/api/requests/${id}`, { donationDate: today, donationTime: "00:00" })).body.message, "Pick a time later than now");
    assert.equal((await owner.patch(`/api/requests/${id}`, { donationDate: addDays(today, -1) })).body.message, "Donation date can't be in the past");
  });
});

describe("demo requests never run dry", () => {
  test("the daily job moves seeded open and in-progress requests near their date 14-21 days on, nothing else", async () => {
    process.env.CRON_SECRET = "cron-test";
    const owner = await api.as("donor");
    const today = dhakaDate();
    const soon = await api.addRequest(owner, { seed: true, donationDate: addDays(today, 1) });
    const passed = await api.addRequest(owner, { seed: true, donationDate: addDays(today, -2) });
    const later = await api.addRequest(owner, { seed: true, donationDate: addDays(today, 10) });
    const real = await api.addRequest(owner, { donationDate: addDays(today, 1) });
    const done = await api.addRequest(owner, { seed: true, status: "done", donationDate: addDays(today, 1) });
    const going = await api.addRequest(owner, { seed: true, status: "inprogress", donationDate: addDays(today, 2) });

    const run = await api.request("GET", "/api/cron/donate-again", { headers: { authorization: "Bearer cron-test" } });
    assert.equal(run.body.data.demoRequestsMoved, 3);
    const dateOf = async (id: string) => (await api.requests.findOne({ recipientName: { $exists: true }, _id: new (await import("mongodb")).ObjectId(id) }))!.donationDate;
    for (const id of [soon, passed, going]) {
      const d = await dateOf(id);
      assert.ok(d >= addDays(today, 14) && d <= addDays(today, 21), d);
    }
    assert.equal(await dateOf(later), addDays(today, 10));
    assert.equal(await dateOf(real), addDays(today, 1));
    assert.equal(await dateOf(done), addDays(today, 1));
  });
});

describe("phone after a match", () => {
  test("only the requester sees the donors' phones and only a donor sees the requester's", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor");
    const admin = await api.as("admin");
    assert.equal((await owner.patch("/api/users/me", { phone: "+880 1712 345678" })).body.data.phone, "+880 1712 345678");
    assert.equal((await donor.patch("/api/users/me", { phone: "01812-000111" })).status, 200);
    assert.equal((await donor.patch("/api/users/me", { phone: "call me" })).status, 400);
    // 8 to 15 digits, spaces and dashes don't count
    assert.equal((await donor.patch("/api/users/me", { phone: "123-4567" })).body.message, "Phone must have 8 to 15 digits");
    assert.equal((await donor.patch("/api/users/me", { phone: "+1234 5678 9012 3456" })).status, 400);
    assert.equal((await donor.patch("/api/users/me", { phone: "1234 5678" })).status, 200);
    assert.equal((await donor.patch("/api/users/me", { phone: "01812-000111" })).status, 200);
    const id = await api.addRequest(owner);

    // nobody sees a phone before the match
    assert.equal((await donor.get(`/api/requests/${id}`)).body.data.requesterPhone, undefined);
    await donor.post(`/api/requests/${id}/donate`);
    assert.equal((await owner.get(`/api/requests/${id}`)).body.data.donors[0].phone, "01812-000111");
    assert.equal((await donor.get(`/api/requests/${id}`)).body.data.requesterPhone, "+880 1712 345678");
    const staff = await admin.get(`/api/requests/${id}`);
    assert.doesNotMatch(staff.text, /345678|000111/);
    // staff see who confirmed, without phones
    assert.deepEqual(Object.keys(staff.body.data.donors[0]).sort(), ["at", "email", "id", "name"]);
    assert.equal(staff.body.data.donors[0].id, donor.id);
    const volunteerView = await (await api.as("volunteer")).get(`/api/requests/${id}`);
    assert.equal(volunteerView.body.data.donors.length, 1);

    // never in lists, search, cards or the admin user list
    for (const text of [
      (await owner.get("/api/requests/mine")).text,
      (await admin.get("/api/requests")).text,
      (await admin.get("/api/admin/users")).text,
      (await api.request("GET", "/api/donors/search")).text,
      (await api.request("GET", `/api/requests/${id}/card`)).text,
    ]) {
      assert.doesNotMatch(text, /345678|000111/);
    }
    assert.equal((await owner.patch("/api/users/me", { phone: "" })).body.data.phone, null);
  });
});

describe("donor search pages and compatible groups", () => {
  test("pages with a total, exact group first, then compatible ones", async () => {
    for (let i = 0; i < 12; i++) await api.as("donor", { name: `B plus ${String(i).padStart(2, "0")}`, bloodGroup: "B+" });
    await api.as("donor", { name: "Omar O neg", bloodGroup: "O-" });
    await api.as("donor", { name: "Bina B neg", bloodGroup: "B-" });
    await api.as("donor", { name: "Ali A pos", bloodGroup: "A+" });

    const first = await api.request("GET", "/api/donors/search?bloodGroup=B%2B&limit=5");
    assert.deepEqual([first.body.data.length, first.body.meta.total, first.body.meta.pages], [5, 12, 3]);
    const third = await api.request("GET", "/api/donors/search?bloodGroup=B%2B&limit=5&page=3");
    assert.equal(third.body.data.length, 2);

    const wide = await api.request("GET", "/api/donors/search?bloodGroup=B%2B&includeCompatible=true&limit=50");
    assert.equal(wide.body.meta.total, 14);
    const tail = wide.body.data.slice(-2).map((d: { name: string; match: string }) => [d.name, d.match]);
    assert.deepEqual(tail, [["Bina B neg", "compatible"], ["Omar O neg", "compatible"]]);
    assert.ok(wide.body.data.slice(0, 12).every((d: { match: string }) => d.match === "exact"));
  });
});

describe("donate again email", () => {
  test("only with the cron secret; donors whose 90 days ended yesterday, emails on", async () => {
    assert.equal((await api.request("GET", "/api/cron/donate-again")).status, 503);
    process.env.CRON_SECRET = "cron-test";
    assert.equal((await api.request("GET", "/api/cron/donate-again", { headers: { authorization: "Bearer nope" } })).status, 401);

    const today = dhakaDate();
    await api.as("donor", { email: "ready@t.dev", lastDonatedAt: addDays(today, -90) });
    await api.as("donor", { email: "quiet@t.dev", lastDonatedAt: addDays(today, -90), emailNearby: false });
    await api.as("donor", { email: "early@t.dev", lastDonatedAt: addDays(today, -89) });
    await api.as("donor", { email: "long@t.dev", lastDonatedAt: addDays(today, -200) });

    // no smtp: found but nothing sent
    const dry = await api.request("GET", "/api/cron/donate-again", { headers: { authorization: "Bearer cron-test" } });
    assert.deepEqual([dry.status, dry.body.data.found, dry.body.data.sent], [200, 1, 0]);

    process.env.SMTP_USER = "site@gmail.test";
    process.env.SMTP_PASS = "test-only";
    const sent: Array<{ to: string; subject: string }> = [];
    mailTransport.send = async (emails) => {
      sent.push(...emails);
    };
    const run = await api.request("GET", "/api/cron/donate-again", { headers: { authorization: "Bearer cron-test" } });
    assert.equal(run.body.data.sent, 1);
    assert.deepEqual(sent.map((e) => [e.to, e.subject]), [["ready@t.dev", "You can donate blood again"]]);
  });
});
