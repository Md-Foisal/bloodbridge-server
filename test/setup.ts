import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { MongoClient, ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import type { DonationRequestDoc } from "../src/app/modules/request/request.interface.js";
import type { UserDoc } from "../src/app/modules/user/user.interface.js";
import type { Role } from "../src/app/utils/constants.js";
import { addDays, dhakaDate } from "../src/app/utils/dates.js";

// runs the real express app against a throwaway mongodb, plus a tiny server that
// plays the next.js app by serving a public key on /api/auth/jwks. no .env or real keys needed

const listen = (server: Server) =>
  new Promise<string>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });

const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });

type FetchHandler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

export async function startApi(env: Record<string, string> = {}) {
  const mongo = await MongoMemoryServer.create();
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "EdDSA" };

  const authServer = createServer((req, res) => {
    res.statusCode = req.url === "/api/auth/jwks" ? 200 : 404;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  const clientUrl = await listen(authServer);

  // set before the app runs. dotenv never overwrites these, so a local .env can't point tests at a real db
  Object.assign(process.env, {
    MONGODB_URI: mongo.getUri(),
    DB_NAME: "blood_test",
    CLIENT_URL: clientUrl,
    SERVER_URL: "https://api.test.local",
    SSLCOMMERZ_STORE_ID: "teststore",
    SSLCOMMERZ_STORE_PASSWORD: "teststore@ssl",
    SSLCOMMERZ_IS_LIVE: "false",
    GEMINI_API_KEY: "test-key",
    GEMINI_MODEL: "gemini-test",
    ...env,
  });
  const { default: app } = await import("../src/app.js");
  const { closeDb } = await import("../src/app/config/db.js");

  const apiServer = createServer(app);
  const url = await listen(apiServer);
  const mongoClient = await new MongoClient(mongo.getUri()).connect();
  const db = mongoClient.db("blood_test");
  const users = db.collection<UserDoc>("user");
  const requests = db.collection<DonationRequestDoc>("donationRequests");

  // calls to the outside world (sslcommerz, gemini) go to a test handler, local calls stay real
  const realFetch = globalThis.fetch;
  let outside: FetchHandler | null = null;
  const outsideCalls: URL[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(input instanceof Request ? input.url : input.toString());
    if (target.hostname === "127.0.0.1") return realFetch(input, init);
    outsideCalls.push(target);
    if (!outside) throw new Error(`unexpected outside call in a test: ${target}`);
    return outside(target, init);
  }) as typeof fetch;
  const mockOutside = (handler: FetchHandler | null) => {
    outside = handler;
    outsideCalls.length = 0;
  };

  async function token(userId: string, options: { issuer?: string; expires?: string } = {}) {
    return new SignJWT({ id: userId })
      .setProtectedHeader({ alg: "EdDSA", kid: "test" })
      .setSubject(userId)
      .setIssuer(options.issuer ?? clientUrl)
      .setAudience(clientUrl)
      .setIssuedAt()
      .setExpirationTime(options.expires ?? "1h")
      .sign(privateKey);
  }

  // every call gets its own ip unless a test sets one, so rate limits stay out of the way
  let calls = 0;
  async function request(
    method: string,
    path: string,
    options: { token?: string; body?: unknown; raw?: string; form?: Record<string, string>; headers?: Record<string, string> } = {},
  ) {
    calls += 1;
    const headers: Record<string, string> = { "x-forwarded-for": `10.1.${calls >> 8}.${calls & 255}`, ...options.headers };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    let body: string | undefined;
    if (options.raw !== undefined) {
      headers["content-type"] = "application/json";
      body = options.raw;
    } else if (options.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(options.form).toString();
    } else if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    const res = await realFetch(url + path, { method, headers, body, redirect: "manual" });
    const text = await res.text();
    let json: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, body: json, text, headers: res.headers };
  }

  let userCount = 0;
  // a saved user plus shortcuts to call the api as them
  async function as(role: Role, extra: Partial<UserDoc> = {}) {
    const _id = new ObjectId();
    userCount += 1;
    const doc: UserDoc = {
      _id,
      name: `${role} ${userCount}`,
      email: `${role}${userCount}@test.dev`,
      emailVerified: false,
      image: "https://i.ibb.co/test/avatar.png",
      role,
      status: "active",
      bloodGroup: "O+",
      districtId: "47",
      district: "Dhaka",
      upazilaId: "366",
      upazila: "Dhamrai",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...extra,
    };
    await users.insertOne(doc);
    const t = await token(_id.toHexString());
    return {
      _id,
      id: _id.toHexString(),
      doc,
      token: t,
      get: (path: string) => request("GET", path, { token: t }),
      post: (path: string, body: unknown = {}) => request("POST", path, { token: t, body }),
      patch: (path: string, body: unknown = {}) => request("PATCH", path, { token: t, body }),
      delete: (path: string) => request("DELETE", path, { token: t }),
    };
  }

  // a request straight in the db, for tests that need a certain status or date
  async function addRequest(owner: { _id: ObjectId; doc: UserDoc }, extra: Partial<DonationRequestDoc> = {}) {
    const now = new Date();
    const doc: DonationRequestDoc = {
      requesterId: owner._id,
      requesterName: owner.doc.name,
      requesterEmail: owner.doc.email,
      recipientName: "Rahima Begum",
      recipientDistrictId: "47",
      recipientDistrict: "Dhaka",
      recipientUpazilaId: "366",
      recipientUpazila: "Dhamrai",
      hospitalName: "Dhaka Medical College Hospital",
      fullAddress: "Secretariat Rd, Dhaka",
      bloodGroup: "B+",
      donationDate: addDays(dhakaDate(), 3),
      donationTime: "10:30",
      requestMessage: "Needs two bags before surgery on Thursday morning.",
      status: "pending",
      statusHistory: [{ status: "pending", at: now, by: owner._id.toHexString() }],
      createdAt: now,
      updatedAt: now,
      ...extra,
    };
    const { insertedId } = await requests.insertOne(doc);
    return insertedId.toHexString();
  }

  async function stop() {
    globalThis.fetch = realFetch;
    await close(apiServer);
    await close(authServer);
    await mongoClient.close();
    await closeDb();
    await mongo.stop();
  }

  return { url, clientUrl, db, users, requests, request, token, as, addRequest, mockOutside, outsideCalls, stop };
}

export type Api = Awaited<ReturnType<typeof startApi>>;

// a valid body for POST /api/requests
export const newRequest = (extra: Record<string, unknown> = {}) => ({
  recipientName: "Abdul Karim",
  recipientDistrictId: "47",
  recipientUpazilaId: "366",
  hospitalName: "Dhaka Medical College Hospital",
  fullAddress: "Zahir Raihan Rd, Dhaka",
  bloodGroup: "A-",
  donationDate: addDays(dhakaDate(), 2),
  donationTime: "09:00",
  requestMessage: "My father needs blood for a heart surgery, please help.",
  ...extra,
});
