import { ObjectId, type Filter } from "mongodb";
import { requestsCol, usersCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import { REQUEST_STATUSES, URGENCIES, type RequestStatus, type Urgency } from "../../utils/constants.js";
import { addDays, dhakaDate, dhakaDayStart, dhakaTime, readableDateTime, stillAheadFilter } from "../../utils/dates.js";
import { inBackground } from "../../utils/mailer.js";
import { isProfileComplete } from "../user/user.utils.js";
import { emailDonorComing, emailNearbyDonors } from "./request.emails.js";
import { escapeRegex, paged, skipFor, type PageQuery } from "../../utils/pagination.js";
import { geoService } from "../geo/geo.service.js";
import { notificationService } from "../notification/notification.service.js";
import type { DonationRequestDoc } from "./request.interface.js";
import type { CreateRequestInput, PendingSort, UpdateRequestInput } from "./request.validation.js";

const newestFirst = { createdAt: -1 as const, _id: -1 as const };

function location(districtId: string, upazilaId: string) {
  const place = geoService.resolve(districtId, upazilaId);
  if (!place.ok) throw new AppError(400, place.error, "INVALID_LOCATION");
  return {
    recipientDistrictId: place.district.id,
    recipientDistrict: place.district.name,
    recipientUpazilaId: place.upazila.id,
    recipientUpazila: place.upazila.name,
  };
}

// requests made before urgency existed read as normal
// a pending request whose day and time are gone: off the public list and map,
// the owner still sees it with this flag so they can move the date
const isDatePassed = (doc: Pick<DonationRequestDoc, "status" | "donationDate" | "donationTime">) => {
  if (doc.status !== "pending") return false;
  const today = dhakaDate();
  return doc.donationDate < today || (doc.donationDate === today && Boolean(doc.donationTime) && doc.donationTime <= dhakaTime());
};

const shape = <T extends DonationRequestDoc>(doc: T) => ({ ...doc, urgency: doc.urgency ?? "normal", datePassed: isDatePassed(doc) });

// "normal" also matches the old requests that have no urgency saved
const urgencyMatch = (urgency?: Urgency): Filter<DonationRequestDoc> =>
  !urgency ? {} : urgency === "normal" ? { urgency: { $nin: ["critical", "urgent"] } } : { urgency };

// one page of requests plus how many there are per status for the header chips.
// scope = what this list is about (mine, or the search/group/district on all), without the
// status and urgency filters, so the chips stay put when one is clicked
async function list(scope: Filter<DonationRequestDoc>, query: PageQuery & { status?: RequestStatus; urgency?: Urgency }) {
  const col = await requestsCol();
  const listFilter = { ...scope, ...(query.status && { status: query.status }), ...urgencyMatch(query.urgency) };
  const [data, total, statusRows] = await Promise.all([
    col.find(listFilter).sort(newestFirst).skip(skipFor(query)).limit(query.limit).toArray(),
    col.countDocuments(listFilter),
    col.aggregate<{ _id: RequestStatus; count: number }>([{ $match: scope }, { $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
  ]);
  const per = Object.fromEntries(REQUEST_STATUSES.map((s) => [s, statusRows.find((r) => r._id === s)?.count ?? 0]));
  const counts = { all: statusRows.reduce((n, r) => n + r.count, 0), ...per };
  return paged(data.map(shape), total, query, { counts });
}

async function findOr404(id: ObjectId) {
  const doc = await (await requestsCol()).findOne({ _id: id });
  if (!doc) throw new AppError(404, "Donation request not found", "NOT_FOUND");
  return shape(doc);
}

const isOwner = (user: AuthUser, doc: DonationRequestDoc) => doc.requesterId.equals(user._id);

// details page: everyone logged in sees what was filled in when it was created, but the donor's
// name and email only go to the requester, that donor, volunteers and admins
async function details(user: AuthUser, id: ObjectId) {
  const doc = await findOr404(id);
  const mayKnowDonor = isOwner(user, doc) || doc.donor?.id === user.id || user.role === "admin" || user.role === "volunteer";
  if (mayKnowDonor) return shape(doc);
  const { donor: _hidden, ...rest } = shape(doc);
  return rest;
}

function assertOwnerOrAdmin(user: AuthUser, doc: DonationRequestDoc, action: string) {
  if (user.role !== "admin" && !isOwner(user, doc)) {
    throw new AppError(403, `Only the requester or an admin can ${action} this request`, "NOT_OWNER");
  }
}

// a social sign-up has to add blood group and place before asking or giving
function assertProfileComplete(user: AuthUser) {
  if (!isProfileComplete(user.doc)) {
    throw new AppError(403, "Please complete your profile first", "PROFILE_INCOMPLETE");
  }
}

async function create(user: AuthUser, input: CreateRequestInput) {
  assertProfileComplete(user);
  const { recipientDistrictId, recipientUpazilaId, ...rest } = input;
  const now = new Date();
  const doc: DonationRequestDoc = {
    requesterId: user._id,
    requesterName: user.name,
    requesterEmail: user.email,
    ...rest,
    ...location(recipientDistrictId, recipientUpazilaId),
    status: "pending",
    statusHistory: [{ status: "pending", at: now, by: user.id }],
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await (await requestsCol()).insertOne(doc);
  const saved = { ...doc, _id: insertedId };
  inBackground("nearby donor emails", () => emailNearbyDonors(saved));
  return saved;
}

const mine = (user: AuthUser, query: PageQuery & { status?: RequestStatus; urgency?: Urgency }) =>
  list({ requesterId: user._id }, query);

const recent = async (user: AuthUser) =>
  (await (await requestsCol()).find({ requesterId: user._id }).sort(newestFirst).limit(3).toArray()).map(shape);

const urgencyRank = { $indexOfArray: [[...URGENCIES], { $ifNull: ["$urgency", "normal"] }] };
const SORTS: Record<PendingSort, Record<string, 1 | -1>> = {
  // critical first, then urgent, then normal, and inside each the soonest
  urgent: { urgencyRank: 1, donationDate: 1, donationTime: 1, _id: 1 },
  soonest: { donationDate: 1, donationTime: 1, urgencyRank: 1, _id: 1 },
  newest: { createdAt: -1, _id: -1 },
};

// pending and the donation time is still ahead
const openNowFilter = () => ({ status: "pending" as const, ...(stillAheadFilter() as Filter<DonationRequestDoc>) });

// what anyone can see without logging in: enough for the cards, never the requester's
// name, email, the full address, the message, the donor or the status history
const PUBLIC_FIELDS = [
  "_id", "recipientName", "recipientDistrictId", "recipientDistrict", "recipientUpazilaId", "recipientUpazila",
  "hospitalName", "bloodGroup", "donationDate", "donationTime", "urgency", "status", "createdAt",
] as const;
const publicProjection = Object.fromEntries(PUBLIC_FIELDS.map((f) => [f, 1 as const]));

// sorted page of requests, urgencyRank only lives inside the pipeline
const sortedPage = (
  filter: Filter<DonationRequestDoc>,
  sort: Record<string, 1 | -1>,
  skip: number,
  limit: number,
  project: Record<string, 0 | 1> = { urgencyRank: 0 },
) =>
  requestsCol().then((col) =>
    col
      .aggregate<DonationRequestDoc>([
        { $match: filter },
        { $addFields: { urgencyRank } },
        { $sort: sort },
        { $skip: skip },
        { $limit: limit },
        { $project: project },
      ])
      .toArray(),
  );

// public page: only pending ones, filtered and sorted from the url
async function pending(
  query: PageQuery & { bloodGroup?: string; districtId?: string; urgency?: Urgency; current?: boolean; sort?: PendingSort },
) {
  const place = {
    ...(query.bloodGroup && { bloodGroup: query.bloodGroup as DonationRequestDoc["bloodGroup"] }),
    ...(query.districtId && { recipientDistrictId: query.districtId }),
  };
  // only blood that is still needed: asks whose date has passed stay with their owner
  // (current=true used to switch this on, now it is always on)
  const filter: Filter<DonationRequestDoc> = {
    status: "pending",
    $and: [stillAheadFilter() as Filter<DonationRequestDoc>],
    ...place,
    ...urgencyMatch(query.urgency),
  };
  const col = await requestsCol();
  // the header strip: open right now, with the group/district filters but not the urgency one
  const [data, total, urgencyRows] = await Promise.all([
    sortedPage(filter, SORTS[query.sort ?? "urgent"], skipFor(query), query.limit, publicProjection),
    col.countDocuments(filter),
    col.aggregate<{ _id: string; count: number }>([{ $match: { ...openNowFilter(), ...place } }, { $group: { _id: "$urgency", count: { $sum: 1 } } }]).toArray(),
  ]);
  const count = (u: string) => urgencyRows.find((r) => r._id === u)?.count ?? 0;
  const counts = { open: urgencyRows.reduce((n, r) => n + r.count, 0), critical: count("critical"), urgent: count("urgent") };
  // public cards keep their exact field list (nothing here has a passed date anyway)
  return paged(data.map((doc) => ({ ...doc, urgency: doc.urgency ?? "normal" })), total, query, { counts });
}

// volunteer home: what needs someone today, what I have handled, and the next ones in line
async function volunteerOverview(user: AuthUser) {
  const col = await requestsCol();
  const today = dhakaDate();
  const monthStart = dhakaDayStart(`${today.slice(0, 7)}-01`);
  // critical ones, or any whose donation is today or tomorrow
  const attention: Filter<DonationRequestDoc> = {
    $and: [openNowFilter(), { $or: [{ urgency: "critical" }, { donationDate: { $lte: addDays(today, 1) } }] }],
  };
  // a status change I made on someone else's request (not posting my own)
  const handledBy = (extra: object = {}): Filter<DonationRequestDoc> => ({
    requesterId: { $ne: user._id },
    statusHistory: { $elemMatch: { by: user.id, status: { $in: ["inprogress", "done", "canceled"] }, ...extra } },
  });

  const [needs, needsTotal, recent, handled, handledDone, handledThisMonth, queue, queueTotal] = await Promise.all([
    sortedPage(attention, SORTS.urgent, 0, 5),
    col.countDocuments(attention),
    col.find(handledBy()).sort({ updatedAt: -1, _id: -1 }).limit(5).toArray(),
    col.countDocuments(handledBy()),
    col.countDocuments(handledBy({ status: "done" })),
    col.countDocuments(handledBy({ at: { $gte: monthStart } })),
    sortedPage(openNowFilter(), SORTS.soonest, 0, 6),
    col.countDocuments(openNowFilter()),
  ]);
  return {
    needsToday: { total: needsTotal, requests: needs.map(shape) },
    handled: { total: handled, done: handledDone, thisMonth: handledThisMonth, recent: recent.map(shape) },
    queue: { total: queueTotal, requests: queue.map(shape) },
  };
}

function all(
  query: PageQuery & { status?: RequestStatus; bloodGroup?: string; districtId?: string; search?: string; urgency?: Urgency },
) {
  const filter: Filter<DonationRequestDoc> = {};
  if (query.bloodGroup) filter.bloodGroup = query.bloodGroup as DonationRequestDoc["bloodGroup"];
  if (query.districtId) filter.recipientDistrictId = query.districtId;
  if (query.search) {
    const re = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ recipientName: re }, { requesterName: re }, { requesterEmail: re }, { hospitalName: re }, { recipientDistrict: re }];
  }
  return list(filter, query);
}

async function update(user: AuthUser, id: ObjectId, input: UpdateRequestInput) {
  const doc = await findOr404(id);
  assertOwnerOrAdmin(user, doc, "edit");

  const { recipientDistrictId, recipientUpazilaId, ...rest } = input;
  if (rest.donationDate && rest.donationDate !== doc.donationDate && rest.donationDate < dhakaDate()) {
    throw new AppError(400, "Donation date can't be in the past", "VALIDATION_ERROR");
  }
  const set: Partial<DonationRequestDoc> = { ...rest, updatedAt: new Date() };
  if (recipientDistrictId || recipientUpazilaId) {
    Object.assign(set, location(recipientDistrictId ?? doc.recipientDistrictId, recipientUpazilaId ?? ""));
  }
  const updated = await (await requestsCol()).findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: "after" });
  if (!updated) throw new AppError(404, "Donation request not found", "NOT_FOUND");
  return shape(updated);
}

async function remove(user: AuthUser, id: ObjectId) {
  const doc = await findOr404(id);
  assertOwnerOrAdmin(user, doc, "delete");
  await (await requestsCol()).deleteOne({ _id: id });
}

// a finished donation moves the donor's last donation date forward (never back, never into the future)
async function recordDonation(donorId: string, donationDate: string) {
  if (!ObjectId.isValid(donorId)) return;
  const date = donationDate < dhakaDate() ? donationDate : dhakaDate();
  await (await usersCol()).updateOne(
    { _id: new ObjectId(donorId), $or: [{ lastDonatedAt: null }, { lastDonatedAt: { $exists: false } }, { lastDonatedAt: { $lt: date } }] },
    { $set: { lastDonatedAt: date, updatedAt: new Date() } },
  );
}

// requester and donor hear about it, but not the person who clicked
async function notifyClosed(actor: AuthUser, doc: DonationRequestDoc, status: "done" | "canceled") {
  const people = new Set([doc.requesterId.toHexString(), doc.donor?.id].filter((id): id is string => !!id));
  people.delete(actor.id);
  const what = `the ${doc.bloodGroup} donation for ${doc.recipientName} at ${doc.hospitalName}`;
  await notificationService.notify(
    [...people].map((userId) => ({
      userId,
      type: status === "done" ? "request_done" : "request_canceled",
      title: status === "done" ? "Donation completed" : "Donation request canceled",
      body: status === "done" ? `${actor.name} marked ${what} as done. Thank you for helping.` : `${actor.name} canceled ${what}.`,
      link: `/donation-requests/${doc._id}`,
    })),
  );
}

/**
 * - volunteer and admin: can set any status (they manage every request)
 * - the requester: only inprogress -> done or canceled (the two buttons on their table)
 * - anyone else: 403
 */
async function changeStatus(user: AuthUser, id: ObjectId, status: RequestStatus) {
  const doc = await findOr404(id);
  const manager = user.role === "admin" || user.role === "volunteer";

  if (!manager) {
    if (!isOwner(user, doc)) {
      throw new AppError(403, "Only the requester, a volunteer or an admin can change this status", "NOT_OWNER");
    }
    if (doc.status !== "inprogress" || (status !== "done" && status !== "canceled")) {
      throw new AppError(409, "A request can only be marked done or canceled while it is in progress", "BAD_TRANSITION");
    }
  }
  if (doc.status === status) {
    const label = { pending: "pending", inprogress: "in progress", done: "done", canceled: "canceled" }[status];
    throw new AppError(409, `This request is already ${label}`, "SAME_STATUS");
  }

  const now = new Date();
  const update = {
    $set: { status, updatedAt: now },
    $push: { statusHistory: { status, at: now, by: user.id } },
    // back to pending means nobody is coming any more
    ...(status === "pending" && { $unset: { donor: "" as const } }),
  };
  // the status in the filter stops two people changing it at the same moment
  const updated = await (await requestsCol()).findOneAndUpdate({ _id: id, status: doc.status }, update, {
    returnDocument: "after",
  });
  if (!updated) throw new AppError(409, "This request was just changed by someone else, reload and try again", "CONFLICT");
  if (status === "done" && updated.donor) await recordDonation(updated.donor.id, updated.donationDate);
  if (status === "done" || status === "canceled") await notifyClosed(user, updated, status);
  return shape(updated);
}

// details page "Donate" button: pending -> inprogress with the logged in user as donor
async function donate(user: AuthUser, id: ObjectId) {
  assertProfileComplete(user);
  const doc = await findOr404(id);
  if (isOwner(user, doc)) {
    throw new AppError(403, "You can't donate to your own request", "OWN_REQUEST");
  }
  if (doc.status !== "pending") {
    throw new AppError(409, "Someone is already donating for this request", "NOT_PENDING");
  }
  const now = new Date();
  const updated = await (await requestsCol()).findOneAndUpdate(
    { _id: id, status: "pending" },
    {
      $set: { status: "inprogress", donor: { id: user.id, name: user.name, email: user.email }, updatedAt: now },
      $push: { statusHistory: { status: "inprogress", at: now, by: user.id } },
    },
    { returnDocument: "after" },
  );
  if (!updated) throw new AppError(409, "Someone is already donating for this request", "NOT_PENDING");
  await notificationService.notify([
    {
      userId: updated.requesterId,
      type: "donation_offer",
      title: "A donor is coming",
      body: `${user.name} will donate ${updated.bloodGroup} blood for ${updated.recipientName} on ${readableDateTime(updated.donationDate, updated.donationTime)}.`,
      link: `/donation-requests/${updated._id}`,
    },
  ]);
  inBackground("donor coming email", () => emailDonorComing(updated, user.doc));
  return shape(updated);
}

// the public share card: enough for the picture, nothing that points to a person.
// canceled ones are gone, done ones stay so an old share can say it was helped
async function card(id: ObjectId) {
  const doc = await (await requestsCol()).findOne({ _id: id, status: { $ne: "canceled" } });
  if (!doc) throw new AppError(404, "Request not found", "NOT_FOUND");
  return {
    id: doc._id.toHexString(),
    bloodGroup: doc.bloodGroup,
    hospitalName: doc.hospitalName,
    recipientDistrict: doc.recipientDistrict,
    recipientUpazila: doc.recipientUpazila,
    donationDate: doc.donationDate,
    donationTime: doc.donationTime,
    urgency: doc.urgency ?? "normal",
    status: doc.status,
    datePassed: isDatePassed(doc),
  };
}

// what the donor's certificate shows, only for the donor of a finished donation
async function certificate(user: AuthUser, id: ObjectId) {
  const doc = await findOr404(id);
  if (doc.donor?.id !== user.id) throw new AppError(403, "Only the donor can get this certificate", "NOT_DONOR");
  if (doc.status !== "done") throw new AppError(409, "The certificate is ready once the donation is marked done", "NOT_DONE");
  const completedAt = doc.statusHistory.filter((h) => h.status === "done").at(-1)?.at ?? doc.updatedAt;
  const hex = doc._id!.toHexString();
  return {
    certificateNo: `BB-${doc.donationDate.replaceAll("-", "")}-${hex.slice(-6).toUpperCase()}`,
    requestId: hex,
    donorName: doc.donor.name,
    bloodGroup: doc.bloodGroup,
    donationDate: doc.donationDate,
    hospitalName: doc.hospitalName,
    district: doc.recipientDistrict,
    upazila: doc.recipientUpazila,
    recipientFirstName: doc.recipientName.split(" ")[0],
    completedAt,
  };
}

export const requestService = {
  details,
  create,
  mine,
  recent,
  pending,
  volunteerOverview,
  all,
  findOr404,
  update,
  remove,
  changeStatus,
  donate,
  certificate,
  card,
};
