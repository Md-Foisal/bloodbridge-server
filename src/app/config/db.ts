import { MongoClient, type Db } from "mongodb";
import { AppError } from "../utils/AppError.js";
import { config } from "./index.js";

// one client per process, vercel reuses it between requests on a warm function
let clientPromise: Promise<MongoClient> | null = null;
let indexesReady: Promise<void> | null = null;

async function createIndexes(db: Db) {
  await Promise.all([
    db.collection("donationRequests").createIndex({ status: 1, createdAt: -1 }),
    db.collection("donationRequests").createIndex({ requesterId: 1, createdAt: -1 }),
    db.collection("fundings").createIndex({ tranId: 1 }, { unique: true }),
    db.collection("fundings").createIndex({ status: 1, createdAt: -1 }),
    db.collection("user").createIndex({ status: 1, bloodGroup: 1, districtId: 1 }),
    db.collection("contactMessages").createIndex({ createdAt: -1 }),
    // one report per person per request
    db.collection("contactMessages").createIndex(
      { requestId: 1, reporterId: 1 },
      { unique: true, partialFilterExpression: { topic: "report" } },
    ),
    db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
    db.collection("stories").createIndex({ userId: 1 }, { unique: true }),
    db.collection("stories").createIndex({ status: 1, publishedAt: -1 }),
  ]);
}

export async function getDb(): Promise<Db> {
  if (!config.mongoUri) {
    throw new AppError(503, "Database is not configured on the server", "DB_NOT_CONFIGURED");
  }
  if (!clientPromise) {
    clientPromise = new MongoClient(config.mongoUri).connect().catch((err) => {
      // forget the failed attempt so the next request tries again
      clientPromise = null;
      throw err;
    });
  }
  const db = (await clientPromise).db(config.dbName);
  indexesReady ??= createIndexes(db).catch((err) => {
    indexesReady = null;
    throw err;
  });
  await indexesReady;
  return db;
}

// used by tests and scripts so node can exit
export async function closeDb() {
  const client = await clientPromise?.catch(() => null);
  await client?.close();
  clientPromise = null;
  indexesReady = null;
}
