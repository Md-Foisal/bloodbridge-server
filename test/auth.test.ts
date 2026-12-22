import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

const PRIVATE = ["/api/users/me", "/api/requests/mine", "/api/requests/mine/recent", "/api/fundings", "/api/requests", "/api/stats/dashboard", "/api/admin/users"];

describe("401 when the token is missing or bad", () => {
  test("no token, a broken token, or a non bearer header", async () => {
    for (const path of PRIVATE) {
      const none = await api.request("GET", path);
      assert.equal(none.status, 401, path);
      assert.equal(none.body.success, false);
      assert.equal(none.body.code, "UNAUTHORIZED");
      assert.equal((await api.request("GET", path, { token: "x.y.z" })).status, 401, path);
      assert.equal((await api.request("GET", path, { headers: { authorization: "Basic abc" } })).status, 401, path);
    }
  });

  test("expired, wrong issuer, or a user that no longer exists", async () => {
    const donor = await api.as("donor");
    const get = (token: string) => api.request("GET", "/api/users/me", { token });
    const expired = await get(await api.token(donor.id, { expires: "-1m" }));
    assert.equal(expired.status, 401);
    assert.equal(expired.body.code, "INVALID_TOKEN");
    assert.equal((await get(await api.token(donor.id, { issuer: "https://somewhere.else" }))).status, 401);
    assert.equal((await get(await api.token("64b7f0c2a1b2c3d4e5f60718"))).status, 401);
    assert.equal((await get(await api.token("not-an-id"))).status, 401);
  });

  test("a good token works", async () => {
    const donor = await api.as("donor");
    const res = await donor.get("/api/users/me");
    assert.equal(res.status, 200);
    assert.equal(res.body.data.email, donor.doc.email);
  });
});

describe("403 for the wrong role", () => {
  test("donors can't reach admin or volunteer routes", async () => {
    const donor = await api.as("donor");
    for (const path of ["/api/requests", "/api/stats/dashboard", "/api/admin/users", "/api/contact"]) {
      const res = await donor.get(path);
      assert.equal(res.status, 403, path);
      assert.equal(res.body.code, "FORBIDDEN");
    }
  });

  test("volunteers get the shared pages but not the admin ones", async () => {
    const volunteer = await api.as("volunteer");
    assert.equal((await volunteer.get("/api/requests")).status, 200);
    assert.equal((await volunteer.get("/api/stats/dashboard")).status, 200);
    assert.equal((await volunteer.get("/api/admin/users")).status, 403);
    assert.equal((await volunteer.get("/api/contact")).status, 403);
  });

  test("the role comes from the database, not the token", async () => {
    const donor = await api.as("donor");
    assert.equal((await donor.get("/api/admin/users")).status, 403);
    await api.users.updateOne({ _id: donor._id }, { $set: { role: "admin" } });
    assert.equal((await donor.get("/api/admin/users")).status, 200);
  });
});

describe("blocked users", () => {
  test("can still read, but every write is 403 BLOCKED", async () => {
    const donor = await api.as("donor", { status: "blocked" });
    assert.equal((await donor.get("/api/users/me")).status, 200);
    assert.equal((await donor.get("/api/requests/mine")).status, 200);
    for (const res of [
      await donor.post("/api/requests", {}),
      await donor.patch("/api/users/me", { name: "New Name" }),
      await donor.post("/api/fundings/checkout", { amount: 100 }),
    ]) {
      assert.equal(res.status, 403);
      assert.equal(res.body.code, "BLOCKED");
    }
  });

  test("blocking takes effect right away with a token that is still valid", async () => {
    const admin = await api.as("admin");
    const donor = await api.as("donor");
    assert.equal((await admin.patch(`/api/admin/users/${donor.id}/status`, { status: "blocked" })).status, 200);
    const res = await donor.patch("/api/users/me", { name: "Someone" });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "BLOCKED");
  });
});

describe("app basics", () => {
  test("unknown route is a json 404", async () => {
    const res = await api.request("GET", "/api/nothing-here");
    assert.equal(res.status, 404);
    assert.equal(res.body.code, "NOT_FOUND");
  });

  test("broken json body is a clear 400", async () => {
    const donor = await api.as("donor");
    const res = await api.request("POST", "/api/requests", { token: donor.token, raw: '{"recipientName": ' });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "BAD_JSON");
  });

  test("security headers are set and x-powered-by is gone", async () => {
    const res = await api.request("GET", "/");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("x-powered-by"), null);
  });

  test("cors only answers for the client url", async () => {
    const ok = await api.request("GET", "/api/geo/districts", { headers: { origin: api.clientUrl } });
    assert.equal(ok.headers.get("access-control-allow-origin"), api.clientUrl);
    const other = await api.request("GET", "/api/geo/districts", { headers: { origin: "https://evil.example" } });
    assert.equal(other.headers.get("access-control-allow-origin"), null);
  });
});
