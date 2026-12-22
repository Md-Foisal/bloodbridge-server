import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

type Note = { _id: string; type: string; title: string; body: string; link: string; read: boolean };
const notes = async (user: { get: (p: string) => Promise<{ body: { data: Note[]; meta: { unread: number } } }> }) =>
  (await user.get("/api/notifications")).body;

describe("notifications are created", () => {
  test("donating tells the requester", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor", { name: "Tanvir Ahmed" });
    const id = await api.addRequest(owner, { donationDate: "2099-12-31", donationTime: "17:00", recipientName: "Mizanur Rahman", bloodGroup: "B+" });
    await donor.post(`/api/requests/${id}/donate`);

    const { data, meta } = await notes(owner);
    assert.equal(meta.unread, 1);
    assert.equal(data[0].type, "donation_offer");
    assert.equal(data[0].body, "Tanvir Ahmed will donate B+ blood for Mizanur Rahman on 31 Dec 2099 at 5:00 PM.");
    assert.equal(data[0].link, `/donation-requests/${id}`);
    assert.equal(data[0].read, false);
    assert.equal((await notes(donor)).data.length, 0, "the donor clicked, no note for them");
  });

  test("done or canceled tells requester and donor, never the one who clicked", async () => {
    const owner = await api.as("donor");
    const donor = await api.as("donor");
    const volunteer = await api.as("volunteer");

    const doneId = await api.addRequest(owner, { status: "inprogress", donor: { id: donor.id, name: "D", email: "d@x.com" } });
    await owner.patch(`/api/requests/${doneId}/status`, { status: "done" });
    assert.deepEqual((await notes(donor)).data.map((n) => n.type), ["request_done"]);
    assert.equal((await notes(owner)).data.length, 0);

    const cancelId = await api.addRequest(owner, { status: "inprogress", donor: { id: donor.id, name: "D", email: "d@x.com" } });
    await volunteer.patch(`/api/requests/${cancelId}/status`, { status: "canceled" });
    assert.deepEqual((await notes(owner)).data.map((n) => n.type), ["request_canceled"]);
    assert.deepEqual((await notes(donor)).data.map((n) => n.type), ["request_canceled", "request_done"]);
    assert.equal((await notes(volunteer)).data.length, 0);

    // other status changes don't notify
    const otherId = await api.addRequest(owner);
    await volunteer.patch(`/api/requests/${otherId}/status`, { status: "inprogress" });
    assert.equal((await notes(owner)).data.length, 1);
  });

  test("role change, block and unblock tell the user, nothing if nothing changed", async () => {
    const admin = await api.as("admin");
    const user = await api.as("donor");
    const path = `/api/admin/users/${user.id}`;
    await admin.patch(`${path}/role`, { role: "volunteer" });
    await admin.patch(`${path}/role`, { role: "volunteer" });
    await admin.patch(`${path}/status`, { status: "blocked" });
    await admin.patch(`${path}/status`, { status: "active" });
    assert.deepEqual((await notes(user)).data.map((n) => n.type), ["account_unblocked", "account_blocked", "role_changed"]);
    assert.equal((await notes(admin)).data.length, 0);
  });
});

describe("notification endpoints", () => {
  async function userWithNotes(count: number) {
    const admin = await api.as("admin");
    const user = await api.as("donor");
    const roles = ["volunteer", "donor", "admin", "donor", "volunteer"];
    for (let i = 0; i < count; i++) await admin.patch(`/api/admin/users/${user.id}/role`, { role: roles[i % roles.length] });
    return user;
  }

  test("need a login", async () => {
    assert.equal((await api.request("GET", "/api/notifications")).status, 401);
    assert.equal((await api.request("PATCH", "/api/notifications/read-all")).status, 401);
  });

  test("newest first with a limit and the unread count", async () => {
    const user = await userWithNotes(5);
    const res = await user.get("/api/notifications?limit=2");
    assert.equal(res.body.data.length, 2);
    assert.equal(res.body.meta.unread, 5);
    assert.match(res.body.data[0].title, /volunteer/);
    assert.equal((await user.get("/api/notifications?limit=500")).body.data.length, 5);
  });

  test("mark one read, then all; only your own", async () => {
    const user = await userWithNotes(3);
    const stranger = await api.as("donor");
    const [first] = (await notes(user)).data;

    const forbidden = await stranger.patch(`/api/notifications/${first._id}/read`);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.code, "NOT_OWNER");
    assert.equal((await stranger.patch("/api/notifications/64b7f0c2a1b2c3d4e5f60718/read")).status, 404);
    assert.equal((await stranger.patch("/api/notifications/nope/read")).status, 400);

    const one = await user.patch(`/api/notifications/${first._id}/read`);
    assert.equal(one.status, 200);
    assert.equal(one.body.data.read, true);
    assert.equal(one.body.meta.unread, 2);

    // a stranger's read-all doesn't touch my notes
    await stranger.patch("/api/notifications/read-all");
    assert.equal((await notes(user)).meta.unread, 2);

    const all = await user.patch("/api/notifications/read-all");
    assert.deepEqual(all.body, { data: { updated: 2 }, meta: { unread: 0 } });
    assert.equal((await notes(user)).meta.unread, 0);
  });

  test("a blocked user can still read and clear the block notice", async () => {
    const admin = await api.as("admin");
    const user = await api.as("donor");
    await admin.patch(`/api/admin/users/${user.id}/status`, { status: "blocked" });
    const { data } = (await notes(user));
    assert.equal(data[0].type, "account_blocked");
    assert.equal((await user.patch(`/api/notifications/${data[0]._id}/read`)).status, 200);
    assert.equal((await user.patch("/api/notifications/read-all")).status, 200);
    // other writes are still blocked
    assert.equal((await user.patch("/api/users/me", { name: "New" })).body.code, "BLOCKED");
  });
});
