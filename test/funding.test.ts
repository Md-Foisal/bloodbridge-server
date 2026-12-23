import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { startApi, type Api } from "./setup.js";

let api: Api;
before(async () => {
  api = await startApi();
});
after(() => api.stop());
beforeEach(async () => {
  api.mockOutside(null);
  await api.db.collection("fundings").deleteMany({});
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

// a fake sslcommerz: init gives a gateway url, the validator answers with what the test wants
function fakeGateway(validation: (valId: string) => Record<string, string>) {
  const inits: URLSearchParams[] = [];
  api.mockOutside(async (url, init) => {
    if (url.pathname.endsWith("/gwprocess/v4/api.php")) {
      inits.push(new URLSearchParams(String(init?.body)));
      return json({ status: "SUCCESS", GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/testcde123" });
    }
    if (url.pathname.endsWith("/validationserverAPI.php")) {
      return json(validation(url.searchParams.get("val_id") ?? ""));
    }
    return new Response("not found", { status: 404 });
  });
  return inits;
}

async function checkout(amount: number) {
  const donor = await api.as("donor", { name: "Nusrat Jahan" });
  const res = await donor.post("/api/fundings/checkout", { amount });
  return { donor, res, tranId: res.body?.tranId as string };
}

describe("checkout", () => {
  test("opens an sslcommerz session and saves a pending funding", async () => {
    const inits = fakeGateway(() => ({}));
    const { res, tranId } = await checkout(500);
    assert.equal(res.status, 201);
    assert.equal(res.body.url, "https://sandbox.sslcommerz.com/EasyCheckOut/testcde123");
    assert.match(tranId, /^FUND-/);

    const form = inits[0];
    assert.equal(form.get("total_amount"), "500.00");
    assert.equal(form.get("currency"), "BDT");
    assert.equal(form.get("tran_id"), tranId);
    assert.equal(form.get("success_url"), "https://api.test.local/api/fundings/ssl/success");
    assert.equal(form.get("ipn_url"), "https://api.test.local/api/fundings/ssl/ipn");
    assert.equal(form.get("cus_name"), "Nusrat Jahan");

    const saved = await api.db.collection("fundings").findOne({ tranId });
    assert.equal(saved?.status, "pending");
    assert.equal(saved?.amount, 500);
  });

  test("amount must be a whole number between 10 and 100000", async () => {
    fakeGateway(() => ({}));
    const donor = await api.as("donor");
    for (const amount of [0, 5, 10.5, 100001, "abc", undefined]) {
      assert.equal((await donor.post("/api/fundings/checkout", { amount })).status, 400, String(amount));
    }
    assert.equal(api.outsideCalls.length, 0);
  });

  test("needs a login", async () => {
    assert.equal((await api.request("POST", "/api/fundings/checkout", { body: { amount: 100 } })).status, 401);
  });

  test("gateway refusing the session is a 502 and the funding is marked failed", async () => {
    api.mockOutside(() => json({ status: "FAILED", failedreason: "Store Credential Error Or Store is De-active" }));
    const { res } = await checkout(100);
    assert.equal(res.status, 502);
    assert.equal(res.body.message, "The payment could not be started. Please try again.");
    assert.doesNotMatch(res.body.message, /Store Credential/);
    assert.equal(await api.db.collection("fundings").countDocuments({ status: "failed" }), 1);
  });
});

describe("payment callbacks", () => {
  test("success with a VALID val_id marks it paid and sends the browser back", async () => {
    let tran = "";
    fakeGateway((valId) => ({ status: "VALID", tran_id: tran, amount: "250.00", currency: "BDT", card_type: "BKASH-BKash", val_id: valId }));
    const { tranId } = await checkout(250);
    tran = tranId;

    const res = await api.request("POST", "/api/fundings/ssl/success", { form: { tran_id: tranId, val_id: "val123", status: "VALID" } });
    assert.equal(res.status, 303);
    const location = new URL(res.headers.get("location")!);
    assert.equal(location.origin, api.clientUrl);
    assert.equal(location.pathname, "/funding");
    assert.equal(location.searchParams.get("payment"), "success");

    const saved = await api.db.collection("fundings").findOne({ tranId });
    assert.equal(saved?.status, "paid");
    assert.equal(saved?.valId, "val123");
    assert.equal(saved?.cardType, "BKASH-BKash");
    assert.ok(saved?.paidAt);

    // ipn for the same payment after the redirect is fine and changes nothing
    const ipn = await api.request("POST", "/api/fundings/ssl/ipn", { form: { tran_id: tranId, val_id: "val123" } });
    assert.equal(ipn.status, 200);
    assert.equal(ipn.body.status, "paid");
  });

  test("a faked success form is not trusted: validator says no -> failed", async () => {
    fakeGateway(() => ({ status: "INVALID_TRANSACTION" }));
    const { tranId } = await checkout(300);
    const res = await api.request("POST", "/api/fundings/ssl/success", { form: { tran_id: tranId, val_id: "made-up", status: "VALID" } });
    assert.equal(new URL(res.headers.get("location")!).searchParams.get("payment"), "failed");
    assert.equal((await api.db.collection("fundings").findOne({ tranId }))?.status, "failed");
  });

  test("amount or transaction mismatch is not accepted", async () => {
    let tran = "";
    fakeGateway(() => ({ status: "VALID", tran_id: tran, amount: "10.00", currency: "BDT" }));
    const { tranId } = await checkout(1000);
    tran = tranId;
    await api.request("POST", "/api/fundings/ssl/success", { form: { tran_id: tranId, val_id: "v1" } });
    assert.equal((await api.db.collection("fundings").findOne({ tranId }))?.status, "failed");

    fakeGateway(() => ({ status: "VALID", tran_id: "FUND-SOMEONE-ELSE", amount: "1000.00", currency: "BDT" }));
    const second = await checkout(1000);
    await api.request("POST", "/api/fundings/ssl/success", { form: { tran_id: second.tranId, val_id: "v2" } });
    assert.equal((await api.db.collection("fundings").findOne({ tranId: second.tranId }))?.status, "failed");
  });

  test("unknown transaction just redirects as failed", async () => {
    const res = await api.request("POST", "/api/fundings/ssl/success", { form: { tran_id: "FUND-NOPE", val_id: "x" } });
    assert.equal(res.status, 303);
    assert.equal(new URL(res.headers.get("location")!).searchParams.get("payment"), "failed");
  });

  test("fail and cancel callbacks", async () => {
    fakeGateway(() => ({}));
    const failed = await checkout(100);
    const cancelled = await checkout(100);
    const f = await api.request("POST", "/api/fundings/ssl/fail", { form: { tran_id: failed.tranId, status: "FAILED" } });
    const c = await api.request("POST", "/api/fundings/ssl/cancel", { form: { tran_id: cancelled.tranId, status: "CANCELLED" } });
    assert.equal(new URL(f.headers.get("location")!).searchParams.get("payment"), "failed");
    assert.equal(new URL(c.headers.get("location")!).searchParams.get("payment"), "cancelled");
    assert.equal((await api.db.collection("fundings").findOne({ tranId: failed.tranId }))?.status, "failed");
    assert.equal((await api.db.collection("fundings").findOne({ tranId: cancelled.tranId }))?.status, "cancelled");
  });
});

describe("funding list", () => {
  test("only paid ones, newest first, with the total and no emails", async () => {
    const fundings = api.db.collection("fundings");
    const base = { userId: (await api.as("donor"))._id, email: "secret@mail.com", currency: "BDT" };
    await fundings.insertMany([
      { ...base, name: "Arif", amount: 500, tranId: "T1", status: "paid", createdAt: new Date(1), paidAt: new Date(1000) },
      { ...base, name: "Mitu", amount: 1500, tranId: "T2", status: "paid", createdAt: new Date(2), paidAt: new Date(2000) },
      { ...base, name: "Rafi", amount: 9999, tranId: "T3", status: "pending", createdAt: new Date(3) },
      { ...base, name: "Sumi", amount: 9999, tranId: "T4", status: "failed", createdAt: new Date(4) },
    ]);
    const donor = await api.as("donor");
    const res = await donor.get("/api/fundings?limit=1");
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 2);
    assert.equal(res.body.meta.totalAmount, 2000);
    // both were paid back in 1970, so nothing this month
    assert.equal(res.body.meta.monthAmount, 0);
    assert.equal(res.body.data[0].name, "Mitu");
    assert.equal(res.body.data[0].email, undefined);
    assert.equal((await api.request("GET", "/api/fundings")).status, 401);
  });
});

describe("monthly amount", () => {
  test("counts only fundings paid since the 1st of this month in dhaka", async () => {
    const fundings = api.db.collection("fundings");
    const { dhakaDate, dhakaDayStart } = await import("../src/app/utils/dates.js");
    const monthStart = dhakaDayStart(`${dhakaDate().slice(0, 7)}-01`).getTime();
    const base = { userId: (await api.as("donor"))._id, name: "N", email: "e@x.com", currency: "BDT", status: "paid" };
    await fundings.insertMany([
      { ...base, amount: 700, tranId: "M1", createdAt: new Date(monthStart + 1000), paidAt: new Date(monthStart + 60000) },
      { ...base, amount: 300, tranId: "M2", createdAt: new Date(Date.now() - 1000), paidAt: new Date() },
      { ...base, amount: 5000, tranId: "M3", createdAt: new Date(monthStart - 120000), paidAt: new Date(monthStart - 60000) },
      { ...base, amount: 9999, tranId: "M4", status: "pending", createdAt: new Date() },
    ]);
    const { meta } = (await (await api.as("donor")).get("/api/fundings")).body;
    assert.equal(meta.monthAmount, 1000);
    assert.equal(meta.totalAmount, 6000);
  });
});

describe("without sslcommerz keys", () => {
  test("checkout says payment is not set up", async () => {
    const saved = process.env.SSLCOMMERZ_STORE_ID;
    process.env.SSLCOMMERZ_STORE_ID = "";
    try {
      const res = await (await api.as("donor")).post("/api/fundings/checkout", { amount: 100 });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, "PAYMENT_NOT_CONFIGURED");
    } finally {
      process.env.SSLCOMMERZ_STORE_ID = saved;
    }
  });
});
