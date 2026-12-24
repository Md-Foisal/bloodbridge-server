import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { ObjectId } from "mongodb";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());
beforeEach(async () => {
  await api.users.deleteMany({});
  await api.requests.deleteMany({});
  await api.db.collection("stories").deleteMany({});
});

const QUOTE = "A donor came within two hours of the request and stayed until the bag was full. Thank you.";

async function finishedDonation() {
  const owner = await api.as("donor");
  const donor = await api.as("donor", { phone: "+880 1711-000111" });
  const id = await api.addRequest(owner, { recipientName: "Rahim Uddin" });
  await donor.post(`/api/requests/${id}/donate`);
  await owner.patch(`/api/requests/${id}/status`, { status: "done" });
  return { owner, donor, id };
}

describe("stories", () => {
  test("who may write: donor after a finished donation, family after a finished request, volunteer by role", async () => {
    const { owner, donor, id } = await finishedDonation();
    const nobody = await api.as("donor");
    const volunteer = await api.as("volunteer");

    assert.deepEqual((await nobody.get("/api/stories/me")).body.data, { story: null, eligible: false, roles: [], requestId: null });
    assert.deepEqual((await donor.get("/api/stories/me")).body.data.roles, ["donor"]);
    assert.deepEqual((await owner.get("/api/stories/me")).body.data, { story: null, eligible: true, roles: ["family"], requestId: id });
    assert.deepEqual((await volunteer.get("/api/stories/me")).body.data.roles, ["volunteer"]);

    const refused = await nobody.post("/api/stories", { role: "donor", quote: QUOTE });
    assert.deepEqual([refused.status, refused.body.code], [403, "NOT_ELIGIBLE"]);
    assert.equal((await donor.post("/api/stories", { role: "family", quote: QUOTE })).status, 403);
    assert.equal((await donor.post("/api/stories", { role: "donor", quote: "too short" })).status, 400);
    assert.equal((await donor.post("/api/stories", { role: "donor", quote: "x".repeat(321) })).status, 400);
    assert.equal((await owner.post("/api/stories", { role: "family", quote: QUOTE, requestId: new ObjectId().toHexString() })).body.code, "BAD_REQUEST_ID");
    assert.equal((await api.request("POST", "/api/stories", { body: { role: "donor", quote: QUOTE } })).status, 401);

    const family = await owner.post("/api/stories", { role: "family", quote: QUOTE });
    assert.equal(family.status, 201);
    assert.deepEqual([family.body.data.status, family.body.data.requestId], ["pending", id]);
  });

  test("one story per person: sending again replaces it and it waits for the admin again", async () => {
    const { donor } = await finishedDonation();
    const admin = await api.as("admin");
    const first = (await donor.post("/api/stories", { role: "donor", quote: QUOTE })).body.data;
    await admin.patch(`/api/stories/${first.id}`, { status: "published" });
    const again = (await donor.post("/api/stories", { role: "donor", quote: `${QUOTE} Again.` })).body.data;
    assert.deepEqual([again.id, again.status, again.quote], [first.id, "pending", `${QUOTE} Again.`]);
    assert.equal(await api.db.collection("stories").countDocuments(), 1);
    assert.equal((await donor.get("/api/stories/me")).body.data.story.status, "pending");
    assert.deepEqual((await api.request("GET", "/api/stories")).body.data, []);
  });

  test("the home page shows published ones with live numbers and never an email or phone", async () => {
    const { owner, donor, id } = await finishedDonation();
    const admin = await api.as("admin");
    const d = (await donor.post("/api/stories", { role: "donor", quote: QUOTE })).body.data;
    const f = (await owner.post("/api/stories", { role: "family", quote: QUOTE })).body.data;
    await admin.patch(`/api/stories/${d.id}`, { status: "published" });
    await admin.patch(`/api/stories/${f.id}`, { status: "published" });

    const res = await api.request("GET", "/api/stories");
    assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
    assert.doesNotMatch(res.text, /@test\.dev|0111|email|phone/);
    const [fam, don] = res.body.data;
    assert.deepEqual(Object.keys(don).sort(), ["donations", "id", "publishedAt", "quote", "request", "requestsHandled", "role", "user"]);
    assert.deepEqual(Object.keys(don.user).sort(), ["bloodGroup", "district", "image", "name"]);
    assert.deepEqual([don.role, don.donations, don.user.name], ["donor", 1, donor.doc.name]);
    assert.deepEqual([fam.role, fam.request], ["family", { recipientName: "Rahim Uddin", hospital: "Dhaka Medical College Hospital", district: "Dhaka", status: "done" }]);
    assert.equal(fam.request && id.length, 24);

    // hidden or blocked: off the home page
    await admin.patch(`/api/stories/${f.id}`, { status: "hidden" });
    await api.users.updateOne({ _id: donor._id }, { $set: { status: "blocked" } });
    assert.deepEqual((await api.request("GET", "/api/stories")).body.data, []);
  });

  test("only admins list, publish, hide and delete", async () => {
    const { donor } = await finishedDonation();
    const admin = await api.as("admin");
    const volunteer = await api.as("volunteer");
    const s = (await donor.post("/api/stories", { role: "donor", quote: QUOTE })).body.data;

    for (const who of [donor, volunteer]) {
      assert.equal((await who.get("/api/stories/admin")).status, 403);
      assert.equal((await who.patch(`/api/stories/${s.id}`, { status: "published" })).status, 403);
      assert.equal((await who.delete(`/api/stories/${s.id}`)).status, 403);
    }
    const list = await admin.get("/api/stories/admin?status=pending");
    assert.deepEqual([list.body.meta.total, list.body.meta.counts], [1, { pending: 1, published: 0, hidden: 0 }]);
    assert.deepEqual([list.body.data[0].user.name, list.body.data[0].user.email], [donor.doc.name, donor.doc.email]);
    const pub = await admin.patch(`/api/stories/${s.id}`, { status: "published" });
    assert.deepEqual([pub.body.data.status, Boolean(pub.body.data.publishedAt)], ["published", true]);
    assert.equal((await admin.patch(`/api/stories/${s.id}`, { status: "gone" })).status, 400);
    assert.equal((await admin.delete(`/api/stories/${s.id}`)).status, 200);
    assert.equal((await admin.delete(`/api/stories/${s.id}`)).status, 404);
  });
});
