import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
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
  api.mockOutside(null);
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  mailTransport.send = realSend;
  await api.users.deleteMany({});
  await api.requests.deleteMany({});
});

// the emails go out after the response, so give the background job a moment
async function settle(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
}

// a fake gmail that keeps every batch it gets
function fakeGmail() {
  process.env.SMTP_USER = "site@gmail.test";
  process.env.SMTP_PASS = "test-only";
  const batches: Array<Array<{ from: string; to: string; subject: string; text: string; html: string }>> = [];
  mailTransport.send = async (emails) => {
    batches.push(emails);
  };
  return batches;
}

const incomplete = { bloodGroup: undefined, districtId: undefined, district: undefined, upazilaId: undefined, upazila: undefined };

describe("social sign-ups and profileComplete", () => {
  test("me says whether the profile is complete, PATCH completes it and sets emailNearby", async () => {
    const social = await api.as("donor", { ...incomplete, name: "Grace Social" });
    let me = (await social.get("/api/users/me")).body.data;
    assert.deepEqual([me.profileComplete, me.emailNearby, me.bloodGroup, me.role, me.status], [false, true, null, "donor", "active"]);

    // an incomplete profile can't ask for or give blood yet
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const refused = await social.post(`/api/requests/${id}/donate`);
    assert.equal(refused.status, 403);
    assert.deepEqual([refused.body.code, refused.body.message], ["PROFILE_INCOMPLETE", "Please complete your profile first"]);
    assert.equal((await social.post("/api/requests", newRequest())).status, 403);

    const done = await social.patch("/api/users/me", { bloodGroup: "B-", districtId: "47", upazilaId: "366", emailNearby: false });
    assert.equal(done.status, 200);
    me = (await social.get("/api/users/me")).body.data;
    assert.deepEqual([me.profileComplete, me.emailNearby, me.district], [true, false, "Dhaka"]);
    assert.equal((await social.patch("/api/users/me", { emailNearby: "no" })).status, 400);
    assert.equal((await social.post(`/api/requests/${id}/donate`)).status, 200);
  });

  test("donor search, the map coverage and ready counts skip incomplete profiles", async () => {
    await api.as("donor", { name: "Done Donor", bloodGroup: "B-" });
    await api.as("donor", { ...incomplete, name: "Half Social" });
    await api.as("donor", { name: "No Upazila", bloodGroup: "B-", upazilaId: undefined });

    const found = (await api.request("GET", "/api/donors/search")).body.data.map((d: { name: string }) => d.name);
    assert.deepEqual(found, ["Done Donor"]);
    const coverage = (await api.request("GET", "/api/stats/coverage")).body.data;
    assert.deepEqual(coverage, [{ districtId: "47", donors: 1 }]);
    const need = (await api.request("GET", "/api/stats/need")).body.data.find((g: { bloodGroup: string }) => g.bloodGroup === "B-");
    assert.equal(need.readyCount, 1);
  });
});

describe("match emails", () => {
  test("no SMTP_USER/SMTP_PASS: the request is created and nothing is sent", async () => {
    const owner = await api.as("donor");
    await api.as("donor", { bloodGroup: "A-" });
    let calls = 0;
    mailTransport.send = async () => {
      calls += 1;
    };
    process.env.SMTP_USER = "site@gmail.test"; // the password is missing, so still skipped
    const res = await owner.post("/api/requests", newRequest());
    assert.equal(res.status, 201);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(calls, 0);
  });

  test("a new request emails suitable donors in the district, then the division, never the requester's contact", async () => {
    const owner = await api.as("donor", { name: "Rina Requester", email: "rina@private.dev" });
    const old = addDays(dhakaDate(), -120);
    // in Dhaka (47): suits a B- patient
    await api.as("donor", { name: "Bob Bminus", email: "bob@t.dev", bloodGroup: "B-" });
    await api.as("donor", { name: "Ola Ominus", email: "ola@t.dev", bloodGroup: "O-", lastDonatedAt: old });
    // in Dhaka but left out: wrong group, unavailable, resting, emails off, blocked, incomplete
    await api.as("donor", { email: "bplus@t.dev", bloodGroup: "B+" });
    await api.as("donor", { email: "away@t.dev", bloodGroup: "B-", available: false });
    await api.as("donor", { email: "rest@t.dev", bloodGroup: "O-", lastDonatedAt: addDays(dhakaDate(), -10) });
    await api.as("donor", { email: "quiet@t.dev", bloodGroup: "B-", emailNearby: false });
    await api.as("donor", { email: "blocked@t.dev", bloodGroup: "B-", status: "blocked" });
    await api.as("donor", { ...incomplete, email: "social@t.dev" });
    // Gazipur (41) is in the Dhaka division, Cumilla (1) is not
    await api.as("donor", { email: "gazi@t.dev", bloodGroup: "O-", districtId: "41", district: "Gazipur", upazilaId: "317", upazila: "Kaliganj" });
    await api.as("donor", { email: "cumilla@t.dev", bloodGroup: "O-", districtId: "1", district: "Cumilla", upazilaId: "1", upazila: "Debidwar" });

    const batches = fakeGmail();
    const res = await owner.post("/api/requests", newRequest({ bloodGroup: "B-", urgency: "critical" }));
    assert.equal(res.status, 201);
    await settle(() => batches.length > 0);

    assert.equal(batches.length, 1);
    const sent = batches[0];
    // fewer than 5 in the district, so the division fills in
    assert.deepEqual(sent.map((e) => e.to).sort(), ["bob@t.dev", "gazi@t.dev", "ola@t.dev"]);
    const first = sent[0];
    assert.equal(first.subject, "Critical: A patient near you needs B-");
    assert.match(first.text, /Dhaka Medical College Hospital/);
    assert.match(first.text, new RegExp(`/donation-requests/${res.body.data._id}`));
    assert.match(first.text, /dashboard\/profile/);
    for (const e of sent) {
      assert.doesNotMatch(e.text + e.html, /rina@private\.dev|Rina Requester|Zahir Raihan/);
      assert.equal(e.from, '"BloodBridge" <site@gmail.test>');
    }
  });

  test("five or more in the district: no division emails, and at most 20", async () => {
    const owner = await api.as("donor");
    for (let i = 0; i < 24; i++) await api.as("donor", { email: `d${i}@t.dev`, bloodGroup: "O-" });
    await api.as("donor", { email: "gazi@t.dev", bloodGroup: "O-", districtId: "41", district: "Gazipur", upazilaId: "317", upazila: "Kaliganj" });
    const batches = fakeGmail();
    await owner.post("/api/requests", newRequest({ bloodGroup: "AB+" }));
    await settle(() => batches.length > 0);
    assert.equal(batches[0].length, 20);
    assert.ok(!batches[0].some((e) => e.to === "gazi@t.dev"));
  });

  test("pressing Donate emails the requester that a donor is on the way", async () => {
    const owner = await api.as("donor", { email: "owner@t.dev" });
    const donor = await api.as("donor", { name: "Dana Donor", bloodGroup: "O-" });
    const id = await api.addRequest(owner, { recipientName: "Karim Uddin" });
    const batches = fakeGmail();
    assert.equal((await donor.post(`/api/requests/${id}/donate`)).status, 200);
    await settle(() => batches.length > 0);
    assert.equal(batches[0].length, 1);
    assert.equal(batches[0][0].to, "owner@t.dev");
    assert.equal(batches[0][0].subject, "A donor is on the way");
    assert.match(batches[0][0].text, /Dana Donor \(O-\) will donate for Karim Uddin/);
  });

  test("a broken mail service never breaks the request", async () => {
    const owner = await api.as("donor");
    await api.as("donor", { bloodGroup: "A-" });
    fakeGmail();
    let tried = false;
    mailTransport.send = async () => {
      tried = true;
      throw new Error("smtp down");
    };
    const res = await owner.post("/api/requests", newRequest());
    assert.equal(res.status, 201);
    await settle(() => tried);
    assert.ok(tried);
  });
});

describe("passed dates", () => {
  test("the owner moves a passed date ahead and the flag clears, the request is public again", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner, { donationDate: addDays(dhakaDate(), -2), recipientName: "Moved Date" });
    assert.equal((await owner.get(`/api/requests/${id}`)).body.data.datePassed, true);
    const res = await owner.patch(`/api/requests/${id}`, { donationDate: addDays(dhakaDate(), 3), donationTime: "11:00" });
    assert.equal(res.status, 200);
    assert.equal((await owner.get(`/api/requests/${id}`)).body.data.datePassed, false);
    const names = (await api.request("GET", "/api/requests/pending")).body.data.map((r: { recipientName: string }) => r.recipientName);
    assert.deepEqual(names, ["Moved Date"]);
  });
});

describe("donation certificate", () => {
  test("only the donor of a done request gets the certificate data", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor", { name: "Cert Donor" });
    const other = await api.as("admin");
    const donorField = { id: donor.id, name: "Cert Donor", email: donor.doc.email };
    const doneAt = new Date();
    const id = await api.addRequest(owner, {
      status: "done",
      donor: donorField,
      bloodGroup: "B+",
      donationDate: "2026-12-20",
      recipientName: "Rahima Begum",
      statusHistory: [{ status: "done", at: doneAt, by: owner.id }],
    });

    const res = await donor.get(`/api/requests/${id}/certificate`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, {
      certificateNo: `BB-20261220-${id.slice(-6).toUpperCase()}`,
      requestId: id,
      donorName: "Cert Donor",
      bloodGroup: "B+",
      donationDate: "2026-12-20",
      hospitalName: "Dhaka Medical College Hospital",
      district: "Dhaka",
      upazila: "Dhamrai",
      recipientFirstName: "Rahima",
      completedAt: doneAt.toISOString(),
      confirmedByRequester: false,
    });
    assert.equal((await owner.get(`/api/requests/${id}/certificate`)).status, 403);
    assert.equal((await other.get(`/api/requests/${id}/certificate`)).status, 403);
    assert.equal((await api.request("GET", `/api/requests/${id}/certificate`)).status, 401);

    const onTheWay = await api.addRequest(owner, { status: "inprogress", donor: donorField });
    assert.equal((await donor.get(`/api/requests/${onTheWay}/certificate`)).status, 409);
    assert.equal((await donor.get("/api/requests/64b7f0c2a1b2c3d4e5f60789/certificate")).status, 404);
  });
});

describe("share card", () => {
  test("public, only the card fields, cached, 404 for canceled or unknown", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor");
    const id = await api.addRequest(owner, { urgency: "critical", donor: { id: donor.id, name: "Secret Donor", email: "d@t.dev" } });
    const res = await api.request("GET", `/api/requests/${id}/card`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.deepEqual(Object.keys(res.body.data).sort(), [
      "bloodGroup", "confirmedCount", "datePassed", "donationDate", "donationTime", "hospitalName", "id", "recipientDistrict", "recipientUpazila",
      "status", "unitsNeeded", "urgency",
    ]);
    assert.deepEqual([res.body.data.id, res.body.data.urgency, res.body.data.datePassed], [id, "critical", false]);
    assert.deepEqual([res.body.data.unitsNeeded, res.body.data.confirmedCount], [1, 1]);
    assert.doesNotMatch(res.text, /Rahima|Secret Donor|Secretariat|@test\.dev|@t\.dev/);

    const done = await api.addRequest(owner, { status: "done" });
    assert.equal((await api.request("GET", `/api/requests/${done}/card`)).body.data.status, "done");
    const canceled = await api.addRequest(owner, { status: "canceled" });
    assert.equal((await api.request("GET", `/api/requests/${canceled}/card`)).status, 404);
    assert.equal((await api.request("GET", "/api/requests/64b7f0c2a1b2c3d4e5f60789/card")).status, 404);
    const passed = await api.addRequest(owner, { donationDate: addDays(dhakaDate(), -1) });
    assert.equal((await api.request("GET", `/api/requests/${passed}/card`)).body.data.datePassed, true);
  });
});
