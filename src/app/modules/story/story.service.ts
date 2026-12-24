import { ObjectId } from "mongodb";
import { requestArchiveCol, requestsCol, storiesCol, usersCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import { paged, skipFor, type PageQuery } from "../../utils/pagination.js";
import { asDonor } from "../request/request.utils.js";
import type { UserDoc } from "../user/user.interface.js";
import type { StoryDoc, StoryRole, StoryStatus } from "./story.interface.js";
import type { StoryInput } from "./story.validation.js";

const HOME_LIMIT = 6;

// finished donations, live or kept after a delete, each request once (same count as the profile)
async function donationsOf(userId: string) {
  const me = asDonor(userId);
  const [live, kept] = await Promise.all([
    (await requestsCol()).distinct("_id", { ...me, status: "done" }),
    (await requestArchiveCol()).distinct("requestId", { ...(me as object), status: "done" }),
  ]);
  return new Set([...live, ...kept].map(String)).size;
}

// what someone may write as: donor after a finished donation, family after a finished
// request of their own (the newest one), volunteer by role
async function eligibility(user: AuthUser) {
  const [donations, lastDone] = await Promise.all([
    donationsOf(user.id),
    (await requestsCol()).findOne({ requesterId: user._id, status: "done" }, { sort: { updatedAt: -1 }, projection: { _id: 1 } }),
  ]);
  const roles: StoryRole[] = [];
  if (donations > 0) roles.push("donor");
  if (lastDone) roles.push("family");
  if (user.role === "volunteer") roles.push("volunteer");
  return { roles, requestId: lastDone?._id ?? null };
}

const own = (doc: StoryDoc) => ({
  id: doc._id!.toHexString(),
  role: doc.role,
  quote: doc.quote,
  requestId: doc.requestId?.toHexString() ?? null,
  status: doc.status,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

async function mine(user: AuthUser) {
  const [story, { roles, requestId }] = await Promise.all([(await storiesCol()).findOne({ userId: user._id }), eligibility(user)]);
  return { story: story ? own(story) : null, eligible: roles.length > 0, roles, requestId: requestId?.toHexString() ?? null };
}

// a new story, or new words for my old one: either way it waits for an admin again
async function submit(user: AuthUser, input: StoryInput) {
  const { roles, requestId: latest } = await eligibility(user);
  if (!roles.includes(input.role)) {
    const why = { donor: "after your first finished donation", family: "after one of your requests is done", volunteer: "as a volunteer" };
    throw new AppError(403, `You can share a ${input.role} story ${why[input.role]}`, "NOT_ELIGIBLE");
  }
  let requestId: ObjectId | undefined;
  if (input.role === "family") {
    requestId = input.requestId ? new ObjectId(input.requestId) : latest!;
    const ok = await (await requestsCol()).countDocuments({ _id: requestId, requesterId: user._id, status: "done" });
    if (!ok) throw new AppError(400, "Pick one of your finished requests", "BAD_REQUEST_ID");
  }
  const now = new Date();
  const doc = await (await storiesCol()).findOneAndUpdate(
    { userId: user._id },
    {
      $set: { role: input.role, quote: input.quote, status: "pending", publishedAt: null, updatedAt: now, ...(requestId && { requestId }) },
      ...(!requestId && { $unset: { requestId: "" as const } }),
      $setOnInsert: { userId: user._id, createdAt: now },
    },
    { upsert: true, returnDocument: "after" },
  );
  return own(doc!);
}

// the home page: published only, newest first, name, photo and numbers read live.
// never an email or a phone
async function published() {
  const stories = await (await storiesCol()).find({ status: "published" }).sort({ publishedAt: -1, _id: -1 }).limit(HOME_LIMIT * 2).toArray();
  const users = await (await usersCol())
    .find({ _id: { $in: stories.map((s) => s.userId) }, status: { $ne: "blocked" } }, { projection: { name: 1, image: 1, bloodGroup: 1, district: 1 } })
    .toArray();
  const byId = new Map(users.map((u) => [u._id.toHexString(), u]));
  const shown = stories.filter((s) => byId.has(s.userId.toHexString())).slice(0, HOME_LIMIT);
  const requests = await (await requestsCol())
    .find({ _id: { $in: shown.flatMap((s) => (s.role === "family" && s.requestId ? [s.requestId] : [])) } })
    .toArray();
  return Promise.all(
    shown.map(async (s) => {
      const u = byId.get(s.userId.toHexString()) as UserDoc;
      const id = u._id.toHexString();
      const r = s.role === "family" ? requests.find((x) => s.requestId && x._id.equals(s.requestId)) : undefined;
      return {
        id: s._id!.toHexString(),
        role: s.role,
        quote: s.quote,
        publishedAt: s.publishedAt ?? s.updatedAt,
        user: { name: u.name, image: u.image ?? null, bloodGroup: u.bloodGroup ?? null, district: u.district ?? null },
        donations: s.role === "donor" ? await donationsOf(id) : null,
        request: r ? { recipientName: r.recipientName, hospital: r.hospitalName, district: r.recipientDistrict, status: r.status } : null,
        // other people's requests this volunteer moved to done, canceled or back to pending
        requestsHandled:
          s.role === "volunteer"
            ? await (await requestsCol()).countDocuments({
                statusHistory: { $elemMatch: { by: id, status: { $in: ["done", "canceled", "pending"] } } },
                requesterId: { $ne: u._id },
              })
            : null,
      };
    }),
  );
}

async function adminList(query: PageQuery & { status?: StoryStatus }) {
  const col = await storiesCol();
  const filter = query.status ? { status: query.status } : {};
  const [rows, total, counts] = await Promise.all([
    col.find(filter).sort({ updatedAt: -1, _id: -1 }).skip(skipFor(query)).limit(query.limit).toArray(),
    col.countDocuments(filter),
    col.aggregate<{ _id: StoryStatus; n: number }>([{ $group: { _id: "$status", n: { $sum: 1 } } }]).toArray(),
  ]);
  const users = await (await usersCol())
    .find({ _id: { $in: rows.map((s) => s.userId) } }, { projection: { name: 1, email: 1, image: 1 } })
    .toArray();
  const data = rows.map((s) => {
    const u = users.find((x) => x._id.equals(s.userId));
    return { ...own(s), publishedAt: s.publishedAt ?? null, user: { id: s.userId.toHexString(), name: u?.name ?? "Deleted user", email: u?.email ?? null, image: u?.image ?? null } };
  });
  const count = (st: StoryStatus) => counts.find((c) => c._id === st)?.n ?? 0;
  return paged(data, total, query, { counts: { pending: count("pending"), published: count("published"), hidden: count("hidden") } });
}

async function setStatus(id: ObjectId, status: StoryStatus) {
  const now = new Date();
  const doc = await (await storiesCol()).findOneAndUpdate(
    { _id: id },
    { $set: { status, updatedAt: now, publishedAt: status === "published" ? now : null } },
    { returnDocument: "after" },
  );
  if (!doc) throw new AppError(404, "Story not found", "NOT_FOUND");
  return { ...own(doc), publishedAt: doc.publishedAt ?? null };
}

async function remove(id: ObjectId) {
  const { deletedCount } = await (await storiesCol()).deleteOne({ _id: id });
  if (!deletedCount) throw new AppError(404, "Story not found", "NOT_FOUND");
}

export const storyService = { mine, submit, published, adminList, setStatus, remove };
