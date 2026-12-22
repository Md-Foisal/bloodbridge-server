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
    assert.deepEqual(Object.keys(group.body.data[0]).sort(), ["available", "bloodGroup", "district", "eligible", "id", "image", "name", "nextEligibleAt", "upazila"]);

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
