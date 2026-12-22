import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";
import { newRequest, startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

const today = dhakaDate();

describe("urgency", () => {
  test("defaults to normal, can be set on create and edit, bad values are 400", async () => {
    const donor = await api.as("donor");
    const plain = await donor.post("/api/requests", newRequest());
    assert.equal(plain.body.data.urgency, "normal");

    const critical = await donor.post("/api/requests", newRequest({ urgency: "critical" }));
    assert.equal(critical.status, 201);
    assert.equal(critical.body.data.urgency, "critical");

    const edited = await donor.patch(`/api/requests/${plain.body.data._id}`, { urgency: "urgent" });
    assert.equal(edited.body.data.urgency, "urgent");

    assert.equal((await donor.post("/api/requests", newRequest({ urgency: "panic" }))).status, 400);
    assert.equal((await donor.patch(`/api/requests/${plain.body.data._id}`, { urgency: "" })).status, 400);
  });

  test("old requests without urgency read as normal everywhere", async () => {
    const owner = await api.as("donor");
    const id = await api.addRequest(owner);
    assert.equal((await owner.get(`/api/requests/${id}`)).body.data.urgency, "normal");
    assert.equal((await owner.get("/api/requests/mine/recent")).body.data[0].urgency, "normal");
    assert.equal((await owner.get("/api/requests/mine")).body.data[0].urgency, "normal");
  });

  test("public list: critical, urgent, normal, then the nearest date and time", async () => {
    await api.requests.deleteMany({});
    const owner = await api.as("donor");
    const add = (recipientName: string, urgency: string | undefined, days: number, time: string) =>
      api.addRequest(owner, { recipientName, donationDate: addDays(today, days), donationTime: time, ...(urgency && { urgency: urgency as "normal" }) });
    await add("normal-soon", "normal", 1, "09:00");
    await add("old-no-urgency", undefined, 1, "08:00");
    await add("urgent-later", "urgent", 5, "10:00");
    await add("critical-later", "critical", 4, "18:00");
    await add("critical-sooner", "critical", 4, "07:30");
    await add("urgent-sooner", "urgent", 2, "10:00");
    await api.addRequest(owner, { recipientName: "not-pending", urgency: "critical", status: "inprogress" });

    const names = (await api.request("GET", "/api/requests/pending")).body.data.map((r: { recipientName: string }) => r.recipientName);
    assert.deepEqual(names, ["critical-sooner", "critical-later", "urgent-sooner", "urgent-later", "old-no-urgency", "normal-soon"]);

    const page2 = await api.request("GET", "/api/requests/pending?limit=4&page=2");
    assert.deepEqual(page2.body.data.map((r: { recipientName: string }) => r.recipientName), ["old-no-urgency", "normal-soon"]);
    assert.equal(page2.body.meta.total, 6);

    assert.equal((await api.request("GET", "/api/requests/pending?urgency=critical")).body.meta.total, 2);
    // normal includes the old ones without the field
    assert.equal((await api.request("GET", "/api/requests/pending?urgency=normal")).body.meta.total, 2);
    assert.equal((await api.request("GET", "/api/requests/pending?urgency=huge")).status, 400);
  });

  test("dashboard lists filter by urgency, together with search", async () => {
    await api.requests.deleteMany({});
    const owner = await api.as("donor");
    await api.addRequest(owner, { urgency: "critical", hospitalName: "Square Hospital" });
    await api.addRequest(owner, { urgency: "critical", hospitalName: "Evercare Hospital" });
    await api.addRequest(owner, { hospitalName: "Square Hospital" });
    const admin = await api.as("admin");
    assert.equal((await admin.get("/api/requests?urgency=critical")).body.meta.total, 2);
    assert.equal((await admin.get("/api/requests?urgency=critical&search=square")).body.meta.total, 1);
    assert.equal((await admin.get("/api/requests?urgency=normal&search=square")).body.meta.total, 1);
    assert.equal((await owner.get("/api/requests/mine?urgency=normal")).body.meta.total, 1);
  });
});
