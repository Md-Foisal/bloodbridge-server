import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

describe("profile", () => {
  test("me returns the contract shape", async () => {
    const donor = await api.as("donor");
    const { body } = await donor.get("/api/users/me");
    assert.deepEqual(Object.keys(body.data).sort(), [
      "available", "bloodGroup", "coverImage", "createdAt", "district", "districtId", "donationsCount", "eligible", "email", "emailNearby", "id", "image",
      "lastDonatedAt", "memberSince", "name", "nextEligibleAt", "phone", "profileComplete", "requestsCreated", "role", "status", "upazila", "upazilaId",
    ]);
    assert.equal(body.data.role, "donor");
  });

  test("updates name, blood group and location, never email, role or status", async () => {
    const donor = await api.as("donor");
    const res = await donor.patch("/api/users/me", {
      name: "Sadia Islam",
      bloodGroup: "AB-",
      districtId: "1",
      upazilaId: "1",
      email: "new@mail.com",
      role: "admin",
      status: "active",
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.name, "Sadia Islam");
    assert.equal(res.body.data.bloodGroup, "AB-");
    assert.equal(res.body.data.district, "Cumilla");
    assert.equal(res.body.data.upazila, "Debidwar");
    assert.equal(res.body.data.email, donor.doc.email);
    assert.equal(res.body.data.role, "donor");
  });

  test("cover image: optional https link, null or empty clears it", async () => {
    const donor = await api.as("donor");
    assert.equal((await donor.get("/api/users/me")).body.data.coverImage, null);
    const url = "https://i.ibb.co/abc123/cover.jpg";
    const set = await donor.patch("/api/users/me", { coverImage: url });
    assert.equal(set.status, 200);
    assert.equal(set.body.data.coverImage, url);
    assert.equal((await donor.patch("/api/users/me", { coverImage: "" })).body.data.coverImage, null);
    await donor.patch("/api/users/me", { coverImage: url });
    assert.equal((await donor.patch("/api/users/me", { coverImage: null })).body.data.coverImage, null);
    for (const bad of ["http://i.ibb.co/x.jpg", "javascript:alert(1)", "not a url", 42]) {
      assert.equal((await donor.patch("/api/users/me", { coverImage: bad })).status, 400, String(bad));
    }
  });

  test("bad updates are rejected", async () => {
    const donor = await api.as("donor");
    assert.equal((await donor.patch("/api/users/me", {})).status, 400);
    assert.equal((await donor.patch("/api/users/me", { bloodGroup: "Z" })).status, 400);
    assert.equal((await donor.patch("/api/users/me", { image: "javascript:alert(1)" })).status, 400);
    // new district needs an upazila from it
    assert.equal((await donor.patch("/api/users/me", { districtId: "1" })).status, 400);
    assert.equal((await donor.patch("/api/users/me", { districtId: "1", upazilaId: "366" })).status, 400);
  });
});

describe("admin user management", () => {
  test("list with status, role and search filters and pagination", async () => {
    await api.users.deleteMany({});
    const admin = await api.as("admin", { name: "Admin Person" });
    await api.as("donor", { name: "Farhana Yasmin" });
    await api.as("donor", { name: "Jahid Hasan", status: "blocked" });
    await api.as("volunteer", { name: "Mahmudul Haque" });

    const all = await admin.get("/api/admin/users?limit=2");
    assert.equal(all.body.meta.total, 4);
    assert.equal(all.body.meta.pages, 2);
    assert.equal((await admin.get("/api/admin/users?status=blocked")).body.data[0].name, "Jahid Hasan");
    assert.equal((await admin.get("/api/admin/users?status=active")).body.meta.total, 3);
    assert.equal((await admin.get("/api/admin/users?role=volunteer")).body.meta.total, 1);
    assert.equal((await admin.get("/api/admin/users?role=donor")).body.meta.total, 2);
    assert.equal((await admin.get("/api/admin/users?search=farhana")).body.meta.total, 1);
    assert.equal((await admin.get("/api/admin/users?status=gone")).status, 400);
  });

  test("block, unblock, make volunteer, make admin", async () => {
    const admin = await api.as("admin");
    const donor = await api.as("donor");
    const path = `/api/admin/users/${donor.id}`;

    assert.equal((await admin.patch(`${path}/status`, { status: "blocked" })).body.data.status, "blocked");
    assert.equal((await admin.patch(`${path}/status`, { status: "active" })).body.data.status, "active");
    assert.equal((await admin.patch(`${path}/role`, { role: "volunteer" })).body.data.role, "volunteer");
    assert.equal((await admin.patch(`${path}/role`, { role: "admin" })).body.data.role, "admin");
    assert.equal((await admin.patch(`${path}/role`, { role: "king" })).status, 400);
    assert.equal((await admin.patch("/api/admin/users/64b7f0c2a1b2c3d4e5f60718/status", { status: "blocked" })).status, 404);
  });

  test("an admin can't block or demote themselves", async () => {
    const admin = await api.as("admin");
    const res = await admin.patch(`/api/admin/users/${admin.id}/role`, { role: "donor" });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "SELF_CHANGE");
    assert.equal((await admin.patch(`/api/admin/users/${admin.id}/status`, { status: "blocked" })).status, 400);
  });

  test("volunteers and donors can't manage users", async () => {
    const donor = await api.as("donor");
    for (const user of [await api.as("volunteer"), await api.as("donor")]) {
      assert.equal((await user.patch(`/api/admin/users/${donor.id}/role`, { role: "admin" })).status, 403);
      assert.equal((await user.patch(`/api/admin/users/${donor.id}/status`, { status: "blocked" })).status, 403);
    }
  });
});
