import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";
import { newRequest, startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

describe("create a donation request", () => {
  test("saves as pending with the requester taken from the token", async () => {
    const donor = await api.as("donor");
    const res = await donor.post("/api/requests", newRequest({ status: "done", requesterEmail: "fake@x.com", requesterName: "Fake" }));
    assert.equal(res.status, 201);
    const data = res.body.data;
    assert.equal(data.status, "pending");
    assert.equal(data.requesterEmail, donor.doc.email);
    assert.equal(data.requesterName, donor.doc.name);
    assert.equal(data.requesterId, donor.id);
    assert.equal(data.recipientDistrict, "Dhaka");
    assert.equal(data.recipientUpazila, "Dhamrai");
    assert.equal(data.statusHistory.length, 1);
  });

  test("clear 400 errors for bad input", async () => {
    const donor = await api.as("donor");
    const missing = await donor.post("/api/requests", {});
    assert.equal(missing.status, 400);
    assert.equal(missing.body.code, "VALIDATION_ERROR");
    assert.ok(missing.body.errors.some((e: { path: string }) => e.path === "recipientName"));

    const cases: Array<[Record<string, unknown>, string]> = [
      [{ bloodGroup: "C+" }, "bloodGroup"],
      [{ donationDate: "2020-01-01" }, "donationDate"],
      [{ donationDate: "2026-02-30" }, "donationDate"],
      [{ donationTime: "25:00" }, "donationTime"],
      [{ requestMessage: "help" }, "requestMessage"],
    ];
    for (const [extra, path] of cases) {
      const res = await donor.post("/api/requests", newRequest(extra));
      assert.equal(res.status, 400, JSON.stringify(extra));
      assert.ok(res.body.errors.some((e: { path: string }) => e.path === path), path);
    }
  });

  test("upazila must belong to the district", async () => {
    const donor = await api.as("donor");
    // 366 is Dhamrai (Dhaka), 1 is Cumilla district
    const res = await donor.post("/api/requests", newRequest({ recipientDistrictId: "1" }));
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "INVALID_LOCATION");
  });
});

describe("my requests", () => {
  test("only my own, newest first, with pagination and status filter", async () => {
    const me = await api.as("donor");
    const other = await api.as("donor");
    await api.addRequest(other);
    const statuses = ["pending", "inprogress", "done", "canceled", "pending", "pending", "done"] as const;
    for (const [i, status] of statuses.entries()) {
      await api.addRequest(me, { status, recipientName: `Patient ${i}`, createdAt: new Date(Date.now() - (10 - i) * 60000) });
    }

    const page1 = await me.get("/api/requests/mine?page=1&limit=3");
    assert.equal(page1.status, 200);
    const counts = { all: 7, pending: 3, inprogress: 1, done: 2, canceled: 1 };
    assert.deepEqual(page1.body.meta, { page: 1, limit: 3, total: 7, pages: 3, counts });
    assert.equal(page1.body.data.length, 3);
    assert.equal(page1.body.data[0].recipientName, "Patient 6");

    const page3 = await me.get("/api/requests/mine?page=3&limit=3");
    assert.equal(page3.body.data.length, 1);

    const pending = await me.get("/api/requests/mine?status=pending");
    assert.equal(pending.body.meta.total, 3);
    // the counts ignore the status filter, so every chip still has its number (and never count other people's)
    assert.deepEqual(pending.body.meta.counts, counts);
    assert.deepEqual((await me.get("/api/requests/mine?urgency=critical")).body.meta.counts, counts, "urgency filter ignored too");
    assert.ok(pending.body.data.every((r: { status: string }) => r.status === "pending"));

    // empty filter means all, a bad one is a 400
    assert.equal((await me.get("/api/requests/mine?status=")).body.meta.total, 7);
    assert.equal((await me.get("/api/requests/mine?status=lost")).status, 400);
  });

  test("recent gives at most 3, newest first", async () => {
    const me = await api.as("donor");
    assert.deepEqual((await me.get("/api/requests/mine/recent")).body.data, []);
    for (let i = 0; i < 5; i++) await api.addRequest(me, { recipientName: `R${i}`, createdAt: new Date(Date.now() + i * 1000) });
    const res = await me.get("/api/requests/mine/recent");
    assert.deepEqual(
      res.body.data.map((r: { recipientName: string }) => r.recipientName),
      ["R4", "R3", "R2"],
    );
  });
});

describe("public pending list", () => {
  test("shows only pending ones and filters by blood group and district", async () => {
    const owner = await api.as("donor");
    await api.requests.deleteMany({});
    await api.addRequest(owner, { bloodGroup: "AB-" });
    await api.addRequest(owner, { bloodGroup: "AB-", recipientDistrictId: "1", recipientDistrict: "Cumilla" });
    await api.addRequest(owner, { bloodGroup: "O+" });
    await api.addRequest(owner, { status: "inprogress", bloodGroup: "AB-" });
    await api.addRequest(owner, { status: "done" });

    const all = await api.request("GET", "/api/requests/pending");
    assert.equal(all.status, 200);
    assert.equal(all.body.meta.total, 3);
    assert.ok(all.body.data.every((r: { status: string }) => r.status === "pending"));

    assert.equal((await api.request("GET", "/api/requests/pending?bloodGroup=AB-")).body.meta.total, 2);
    assert.equal((await api.request("GET", `/api/requests/pending?bloodGroup=${encodeURIComponent("O+")}`)).body.meta.total, 1);
    // a "+" that was not encoded arrives as a space
    assert.equal((await api.request("GET", "/api/requests/pending?bloodGroup=O+")).body.meta.total, 1);
    assert.equal((await api.request("GET", "/api/requests/pending?bloodGroup=AB-&districtId=1")).body.meta.total, 1);
    assert.equal((await api.request("GET", "/api/requests/pending?limit=2")).body.meta.pages, 2);
  });
});

describe("all requests (admin and volunteer)", () => {
  test("lists everyone's requests with status filter and search", async () => {
    await api.requests.deleteMany({});
    const a = await api.as("donor");
    const b = await api.as("donor");
    await api.addRequest(a, { recipientName: "Shirin Akter", status: "pending" });
    await api.addRequest(b, { recipientName: "Kamal Hossain", status: "done" });
    await api.addRequest(b, { recipientName: "Shahana Parvin", status: "done", hospitalName: "Square Hospital" });

    const volunteer = await api.as("volunteer");
    const all = await volunteer.get("/api/requests");
    assert.equal(all.body.meta.total, 3);
    assert.equal((await volunteer.get("/api/requests?status=done")).body.meta.total, 2);
    assert.equal((await volunteer.get("/api/requests?search=square")).body.meta.total, 1);
    // regex characters are treated as text
    assert.equal((await volunteer.get("/api/requests?search=.*")).body.meta.total, 0);
  });
});

describe("details", () => {
  test("any logged in user can open one, 404 and 400 for bad ids", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const viewer = await api.as("donor");
    const res = await viewer.get(`/api/requests/${id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data._id, id);
    assert.equal((await api.request("GET", `/api/requests/${id}`)).status, 401);
    assert.equal((await viewer.get("/api/requests/64b7f0c2a1b2c3d4e5f60718")).status, 404);
    assert.equal((await viewer.get("/api/requests/abc")).status, 400);
  });
});

describe("edit and delete", () => {
  test("the requester can edit their own request", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const res = await owner.patch(`/api/requests/${id}`, { hospitalName: "Square Hospital", recipientDistrictId: "1", recipientUpazilaId: "1" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.hospitalName, "Square Hospital");
    assert.equal(res.body.data.recipientDistrict, "Cumilla");
    // status and requester can't be edited this way
    const sneaky = await owner.patch(`/api/requests/${id}`, { status: "done", requesterEmail: "x@y.z", recipientName: "Rina Das" });
    assert.equal(sneaky.body.data.status, "pending");
    assert.equal(sneaky.body.data.requesterEmail, owner.doc.email);
  });

  test("a new donation date can't be in the past", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const res = await owner.patch(`/api/requests/${id}`, { donationDate: addDays(dhakaDate(), -1) });
    assert.equal(res.status, 400);
  });

  test("admin can edit and delete anyone's, volunteer and other donors can't", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const volunteer = await api.as("volunteer");
    const stranger = await api.as("donor");
    const admin = await api.as("admin");

    for (const user of [volunteer, stranger]) {
      const edit = await user.patch(`/api/requests/${id}`, { hospitalName: "Elsewhere Hospital" });
      assert.equal(edit.status, 403);
      assert.equal(edit.body.code, "NOT_OWNER");
      assert.equal((await user.delete(`/api/requests/${id}`)).status, 403);
    }
    assert.equal((await admin.patch(`/api/requests/${id}`, { hospitalName: "Ibn Sina Hospital" })).status, 200);
    assert.equal((await admin.delete(`/api/requests/${id}`)).status, 200);
    assert.equal((await owner.get(`/api/requests/${id}`)).status, 404);
  });

  test("the requester can delete their own", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    assert.equal((await owner.delete(`/api/requests/${id}`)).status, 200);
    assert.equal((await owner.get(`/api/requests/${id}`)).status, 404);
  });
});

describe("status changes", () => {
  test("requester: only inprogress -> done or canceled", async () => {
    const owner = await api.as("donor");
    const pendingId = await api.addRequest(owner);
    const res = await owner.patch(`/api/requests/${pendingId}/status`, { status: "done" });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "BAD_TRANSITION");

    const doneId = await api.addRequest(owner, { status: "inprogress", donor: { id: "x", name: "Donor", email: "d@x.com" } });
    const done = await owner.patch(`/api/requests/${doneId}/status`, { status: "done" });
    assert.equal(done.status, 200);
    assert.equal(done.body.data.status, "done");
    assert.equal(done.body.data.statusHistory.at(-1).status, "done");
    // done is final for the requester
    assert.equal((await owner.patch(`/api/requests/${doneId}/status`, { status: "canceled" })).status, 409);

    const cancelId = await api.addRequest(owner, { status: "inprogress" });
    assert.equal((await owner.patch(`/api/requests/${cancelId}/status`, { status: "canceled" })).body.data.status, "canceled");

    // the donor didn't come: the requester can open it again
    const backId = await api.addRequest(owner, { status: "inprogress" });
    assert.equal((await owner.patch(`/api/requests/${backId}/status`, { status: "pending" })).body.data.status, "pending");
    assert.equal((await owner.patch(`/api/requests/${backId}/status`, { status: "inprogress" })).status, 409);
  });

  test("another donor can't change someone else's status", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner, { status: "inprogress" });
    const stranger = await api.as("donor");
    const res = await stranger.patch(`/api/requests/${id}/status`, { status: "done" });
    assert.equal(res.status, 403);
  });

  test("volunteer and admin can set any status", async () => {
    const owner = await api.as("donor");
    const volunteer = await api.as("volunteer");
    const admin = await api.as("admin");
    const id = await api.addRequest(owner, { status: "inprogress", donor: { id: "x", name: "Donor", email: "d@x.com" } });

    const back = await volunteer.patch(`/api/requests/${id}/status`, { status: "pending" });
    assert.equal(back.status, 200);
    assert.equal(back.body.data.status, "pending");
    assert.equal(back.body.data.donor, undefined, "going back to pending clears the donor");

    assert.equal((await admin.patch(`/api/requests/${id}/status`, { status: "canceled" })).body.data.status, "canceled");
    assert.equal((await volunteer.patch(`/api/requests/${id}/status`, { status: "canceled" })).status, 409);
    assert.equal((await volunteer.patch(`/api/requests/${id}/status`, { status: "lost" })).status, 400);
  });
});

describe("donate flow", () => {
  test("pending -> inprogress with the donor saved, only once", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const donor = await api.as("donor", { name: "Tanvir Ahmed" });

    const res = await donor.post(`/api/requests/${id}/donate`, { donorName: "ignored", donorEmail: "ignored@x.com" });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, "inprogress");
    assert.deepEqual(res.body.data.donor, { id: donor.id, name: "Tanvir Ahmed", email: donor.doc.email });

    const second = await (await api.as("donor")).post(`/api/requests/${id}/donate`);
    assert.equal(second.status, 409);
    assert.equal(second.body.code, "NOT_PENDING");

    // the requester now sees the donor and can finish it
    const done = await owner.patch(`/api/requests/${id}/status`, { status: "done" });
    assert.equal(done.body.data.status, "done");
    assert.equal(done.body.data.donor.name, "Tanvir Ahmed");
  });

  test("can't donate to your own request, blocked users can't donate", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const own = await owner.post(`/api/requests/${id}/donate`);
    assert.equal(own.status, 403);
    assert.equal(own.body.code, "OWN_REQUEST");

    const blocked = await api.as("donor", { status: "blocked" });
    const res = await blocked.post(`/api/requests/${id}/donate`);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "BLOCKED");
    assert.equal((await api.request("POST", `/api/requests/${id}/donate`)).status, 401);
  });

  test("two donors at the same moment: one wins", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    const [a, b] = [await api.as("donor"), await api.as("donor")];
    const results = await Promise.all([a.post(`/api/requests/${id}/donate`), b.post(`/api/requests/${id}/donate`)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  });
});
