import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());

describe("geo", () => {
  test("64 districts and 497 upazilas, filtered by district", async () => {
    const districts = await api.request("GET", "/api/geo/districts");
    assert.equal(districts.body.data.length, 64);
    assert.deepEqual(Object.keys(districts.body.data[0]).sort(), ["bn_name", "id", "name"]);
    assert.equal((await api.request("GET", "/api/geo/upazilas")).body.data.length, 497);
    const dhaka = await api.request("GET", "/api/geo/upazilas?districtId=47");
    assert.ok(dhaka.body.data.length > 0);
    assert.ok(dhaka.body.data.every((u: { district_id: string }) => u.district_id === "47"));
  });
});

describe("donor search", () => {
  test("filters by blood group, district and upazila, hides blocked users and emails", async () => {
    await api.users.deleteMany({});
    await api.as("donor", { name: "Rakib", bloodGroup: "B-", districtId: "47", upazilaId: "366" });
    await api.as("donor", { name: "Sumaiya", bloodGroup: "B-", districtId: "47", upazilaId: "369" });
    await api.as("volunteer", { name: "Hasib", bloodGroup: "B-", districtId: "1", upazilaId: "1" });
    await api.as("donor", { name: "Blocked", bloodGroup: "B-", districtId: "47", status: "blocked" });
    await api.as("donor", { name: "Other", bloodGroup: "O+", districtId: "47" });

    const group = await api.request("GET", "/api/donors/search?bloodGroup=B-");
    assert.deepEqual(group.body.data.map((d: { name: string }) => d.name), ["Hasib", "Rakib", "Sumaiya"]);
    assert.equal(group.body.data[0].email, undefined);
    assert.deepEqual(Object.keys(group.body.data[0]).sort(), ["available", "bloodGroup", "district", "eligible", "id", "image", "match", "name", "nextEligibleAt", "upazila"]);

    assert.equal((await api.request("GET", "/api/donors/search?bloodGroup=B-&districtId=47")).body.data.length, 2);
    assert.equal((await api.request("GET", "/api/donors/search?bloodGroup=B-&districtId=47&upazilaId=369")).body.data.length, 1);
    assert.equal((await api.request("GET", "/api/donors/search?bloodGroup=XY")).status, 400);
  });
});

describe("contact", () => {
  test("saves a message, admin reads them, bad input is 400", async () => {
    const ok = await api.request("POST", "/api/contact", { body: { name: "Rumana Akter", email: "Rumana@Mail.com", message: "Do you organise blood camps in Sylhet?" } });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.data.email, "rumana@mail.com");
    assert.equal((await api.request("POST", "/api/contact", { body: { name: "R", email: "nope", message: "hi" } })).status, 400);

    const admin = await api.as("admin");
    const list = await admin.get("/api/contact");
    assert.equal(list.body.meta.total, 1);
    assert.equal(list.body.data[0].name, "Rumana Akter");
  });

  test("admin inbox: topic, status, filter, new count, mark handled", async () => {
    const contact = api.db.collection("contactMessages");
    await contact.deleteMany({});
    const t = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000);
    // an old message from before topic/status existed
    await contact.insertOne({ name: "Old One", email: "old@mail.com", message: "Sent before the inbox had a status.", createdAt: t(300) });
    const sent = await api.request("POST", "/api/contact", {
      headers: { "x-forwarded-for": "198.51.100.7" },
      body: { name: "Lena Fischer", email: "lena@mail.com", topic: "donating", message: "Can I donate if I visited Bangladesh last year?" },
    });
    assert.equal(sent.status, 201);
    assert.equal(sent.body.data.topic, "donating");
    assert.equal(sent.body.data.status, "new");
    const noTopic = await api.request("POST", "/api/contact", {
      headers: { "x-forwarded-for": "198.51.100.7" },
      body: { name: "Kenji Sato", email: "kenji@mail.com", message: "The map does not load on my old tablet." },
    });
    assert.equal(noTopic.body.data.topic, "other");
    const bad = await api.request("POST", "/api/contact", {
      headers: { "x-forwarded-for": "198.51.100.7" },
      body: { name: "Kenji Sato", email: "kenji@mail.com", topic: "spam", message: "The map does not load on my old tablet." },
    });
    assert.equal(bad.status, 400);

    const admin = await api.as("admin");
    let list = await admin.get("/api/contact");
    assert.deepEqual(list.body.data.map((m: { name: string }) => m.name), ["Kenji Sato", "Lena Fischer", "Old One"]);
    assert.equal(list.body.meta.newCount, 3);
    assert.deepEqual([list.body.data[2].topic, list.body.data[2].status, list.body.data[2].handledAt], ["other", "new", null]);
    assert.deepEqual((await admin.get("/api/contact/count")).body.data, { new: 3 });

    // mark the old one handled
    const oldId = list.body.data[2]._id;
    const done = await admin.patch(`/api/contact/${oldId}`, { status: "handled" });
    assert.equal(done.status, 200);
    assert.equal(done.body.data.status, "handled");
    assert.equal(done.body.data.handledBy, admin.id);
    assert.ok(Date.parse(done.body.data.handledAt));
    assert.deepEqual((await admin.get("/api/contact/count")).body.data, { new: 2 });

    const handled = await admin.get("/api/contact?status=handled");
    assert.deepEqual(handled.body.data.map((m: { name: string }) => m.name), ["Old One"]);
    assert.equal(handled.body.meta.total, 1);
    assert.equal(handled.body.meta.newCount, 2);
    list = await admin.get("/api/contact?status=new&limit=1&page=2");
    assert.deepEqual(list.body.data.map((m: { name: string }) => m.name), ["Lena Fischer"]);
    assert.deepEqual([list.body.meta.total, list.body.meta.pages], [2, 2]);
    assert.equal((await admin.get("/api/contact?status=archived")).status, 400);

    // and back to new
    const back = await admin.patch(`/api/contact/${oldId}`, { status: "new" });
    assert.deepEqual([back.body.data.status, back.body.data.handledAt, back.body.data.handledBy], ["new", null, null]);
    assert.equal((await admin.patch(`/api/contact/${oldId}`, { status: "deleted" })).status, 400);
    assert.equal((await admin.patch("/api/contact/000000000000000000000000", { status: "handled" })).status, 404);
    assert.equal((await admin.patch("/api/contact/nope", { status: "handled" })).status, 400);

    // admin only
    for (const who of [await api.as("volunteer"), await api.as("donor")]) {
      assert.equal((await who.get("/api/contact/count")).status, 403);
      assert.equal((await who.patch(`/api/contact/${oldId}`, { status: "handled" })).status, 403);
    }
    assert.equal((await api.request("GET", "/api/contact/count")).status, 401);
  });

  test("rate limited per ip", async () => {
    const send = () =>
      api.request("POST", "/api/contact", {
        headers: { "x-forwarded-for": "203.0.113.9" },
        body: { name: "Spammer", email: "s@mail.com", message: "Buy cheap things now please" },
      });
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await send()).status);
    assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429]);
  });
});

describe("chat", () => {
  // what gemini's streamGenerateContent sends back (server sent events)
  const sse = (pieces: string[]) =>
    new Response(
      pieces.map((text) => `data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] } }] })}\r\n\r\n`).join(""),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );

  test("streams the answer as plain text with the system prompt sent along", async () => {
    let sent: { systemInstruction?: { parts: Array<{ text: string }> }; contents?: Array<{ role: string }> } = {};
    api.mockOutside(async (url, init) => {
      assert.match(url.pathname, /gemini-test:streamGenerateContent/);
      sent = JSON.parse(String(init?.body));
      return sse(["Most healthy adults ", "aged 18 to 60 can donate. ", "Please consult a healthcare professional."]);
    });
    const res = await api.request("POST", "/api/chat", {
      body: {
        messages: [
          { role: "model", text: "Hi! Ask me anything about blood donation." },
          { role: "user", text: "Who can donate blood?" },
        ],
      },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/plain/);
    assert.equal(res.text, "Most healthy adults aged 18 to 60 can donate. Please consult a healthcare professional.");
    assert.match(sent.systemInstruction?.parts[0].text ?? "", /healthcare professional/);
    // the greeting from the bot is dropped so the chat starts with the user
    assert.equal(sent.contents?.[0].role, "user");
  });

  test("bad input is 400, gemini errors are a json 502", async () => {
    assert.equal((await api.request("POST", "/api/chat", { body: { messages: [] } })).status, 400);
    assert.equal((await api.request("POST", "/api/chat", { body: { messages: [{ role: "model", text: "hi" }] } })).status, 400);
    assert.equal((await api.request("POST", "/api/chat", { body: { messages: [{ role: "user", text: "x".repeat(1001) }] } })).status, 400);

    api.mockOutside(() => new Response(JSON.stringify({ error: { code: 500, message: "boom" } }), { status: 500 }));
    const res = await api.request("POST", "/api/chat", { body: { messages: [{ role: "user", text: "Can I donate after a tattoo?" }] } });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, "CHAT_FAILED");
  });

  test("503 when no gemini key is set", async () => {
    const saved = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "";
    try {
      const res = await api.request("POST", "/api/chat", { body: { messages: [{ role: "user", text: "hello" }] } });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, "CHAT_NOT_CONFIGURED");
    } finally {
      process.env.GEMINI_API_KEY = saved;
    }
  });
});
