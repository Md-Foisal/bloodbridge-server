import { ObjectId, type Filter } from "mongodb";
import { contactCol, requestArchiveCol, requestsCol, usersCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import {
  CAN_RECEIVE_FROM,
  REQUEST_STATUSES,
  URGENCIES,
  type BloodGroup,
  type ReportReason,
  type RequestStatus,
  type Urgency,
  type WithdrawReason,
} from "../../utils/constants.js";
import {
  addDays,
  dhakaDate,
  dhakaDayStart,
  dhakaTime,
  isEligible,
  nextEligibleDate,
  readableDateTime,
  stillAheadFilter,
} from "../../utils/dates.js";
import { inBackground } from "../../utils/mailer.js";
import { isProfileComplete } from "../user/user.utils.js";
import { emailAboutRequest, emailDonorComing, emailNearbyDonors } from "./request.emails.js";
import { asDonor, donorsOf } from "./request.utils.js";
import { escapeRegex, paged, skipFor, type PageQuery } from "../../utils/pagination.js";
import { geoService } from "../geo/geo.service.js";
import { notificationService } from "../notification/notification.service.js";
import type { DonationRequestDoc, RequestDonor } from "./request.interface.js";
import { isLaterToday, type CreateRequestInput, type PendingSort, type UpdateRequestInput } from "./request.validation.js";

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

// when a step was reached: the saved time, or for older requests the status history
const lastTime = (doc: Pick<DonationRequestDoc, "statusHistory">, status: RequestStatus) =>
  (doc.statusHistory ?? []).filter((h) => h.status === status).at(-1)?.at ?? null;

const shape = <T extends DonationRequestDoc>(doc: T) => ({
  ...doc,
  urgency: doc.urgency ?? "normal",
  datePassed: isDatePassed(doc),
  unitsNeeded: doc.unitsNeeded ?? 1,
  donors: donorsOf(doc),
  confirmedCount: donorsOf(doc).length,
  doneAt: doc.status === "done" ? (doc.doneAt ?? lastTime(doc, "done")) : null,
  thankedAt: doc.status === "done" ? (doc.thankedAt ?? null) : null,
  canceledAt: doc.status === "canceled" ? (doc.canceledAt ?? lastTime(doc, "canceled")) : null,
});

// "normal" also matches the old requests that have no urgency saved
const urgencyMatch = (urgency?: Urgency): Filter<DonationRequestDoc> =>
  !urgency ? {} : urgency === "normal" ? { urgency: { $nin: ["critical", "urgent"] } } : { urgency };

// one page of requests plus how many there are per status for the header chips.
// scope = what this list is about (mine, or the search/group/district on all), without the
// status and urgency filters, so the chips stay put when one is clicked
// the requester's photo as it is on their profile now (a photo only, never email or phone)
async function withRequesterImage<T extends { requesterId: ObjectId }>(docs: T[]) {
  const ids = [...new Set(docs.map((d) => d.requesterId.toHexString()))].map((id) => new ObjectId(id));
  const users = ids.length ? await (await usersCol()).find({ _id: { $in: ids } }, { projection: { image: 1 } }).toArray() : [];
  const image = new Map(users.map((u) => [u._id.toHexString(), u.image ?? null]));
  return docs.map((d) => ({ ...d, requesterImage: image.get(d.requesterId.toHexString()) ?? null }));
}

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
  return paged(await withRequesterImage(data.map(shape)), total, query, { counts });
}

async function findOr404(id: ObjectId) {
  const doc = await (await requestsCol()).findOne({ _id: id });
  if (!doc) throw new AppError(404, "Donation request not found", "NOT_FOUND");
  return shape(doc);
}

const isOwner = (user: AuthUser, doc: DonationRequestDoc) => doc.requesterId.equals(user._id);

const isDonorOf = (user: AuthUser, doc: DonationRequestDoc) => donorsOf(doc).some((d) => d.id === user.id);

async function archive(doc: DonationRequestDoc, reason: "deleted" | "reopened", by: AuthUser) {
  const { _id, ...rest } = doc;
  const now = new Date();
  await (await requestArchiveCol()).insertOne({
    ...rest,
    requestId: _id!,
    archivedReason: reason,
    archivedBy: by.id,
    archivedAt: now,
    ...(reason === "deleted" && { deletedAt: now }),
  });
}

// the latest kept copy of a finished donation this user gave to
async function archivedFor(user: AuthUser, id: ObjectId) {
  const copy = await (await requestArchiveCol()).find({ requestId: id, $or: [{ "donor.id": user.id }, { "donors.id": user.id }] }).sort({ archivedAt: -1 }).limit(1).next();
  if (!copy) return null;
  const { requestId, archivedReason, archivedBy: _by, archivedAt: _at, _id: _copyId, ...doc } = copy;
  return { doc: { ...doc, _id: requestId } as DonationRequestDoc, deleted: archivedReason === "deleted" };
}

// phone numbers by user id, for the two sides of a match only
async function phonesOf(ids: string[]) {
  const valid = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  if (!valid.length) return new Map<string, string>();
  const rows = await (await usersCol()).find({ _id: { $in: valid }, phone: { $type: "string", $ne: "" } }, { projection: { phone: 1 } }).toArray();
  return new Map(rows.map((r) => [r._id.toHexString(), r.phone as string]));
}

// details page: everyone logged in sees what was filled in when it was created, but the donors'
// names and emails only go to the requester, the donors, volunteers and admins.
// phones are stricter: the requester sees the donors' phones, a donor sees the requester's
async function details(user: AuthUser, id: ObjectId) {
  const [doc] = await withRequesterImage([await detailsFor(user, id)]);
  return doc;
}

async function detailsFor(user: AuthUser, id: ObjectId) {
  const live = await (await requestsCol()).findOne({ _id: id });
  if (!live) {
    // a deleted finished donation (even one staff reopened before it was deleted):
    // only its donors can still open it, from their history
    const kept = await archivedFor(user, id);
    if (!kept) throw new AppError(404, "Donation request not found", "NOT_FOUND");
    return { ...shape(kept.doc), deleted: true };
  }
  const doc = live;
  const owner = isOwner(user, doc);
  const donor = isDonorOf(user, doc);
  const mayKnowDonor = owner || donor || user.role === "admin" || user.role === "volunteer";
  // what the confirm modal should mention if this person presses Donate
  const shaped = { ...shape(doc), ...(!owner && !donor && { warnings: donateWarnings(user, doc) }) };
  if (!mayKnowDonor) {
    const { donor: _d, donors: _all, withdrawals: _w, thankYouNote: _n, ...rest } = shaped;
    return rest;
  }
  if (owner && shaped.donors.length) {
    const phones = await phonesOf(shaped.donors.map((d) => d.id));
    return { ...shaped, donors: shaped.donors.map((d) => ({ ...d, phone: phones.get(d.id) ?? null })) };
  }
  if (donor) {
    const phones = await phonesOf([doc.requesterId.toHexString()]);
    return { ...shaped, requesterPhone: phones.get(doc.requesterId.toHexString()) ?? null };
  }
  return shaped;
}

// tells donors who were counting on this request, in the app and (if mail is set up) by email
async function tellDonors(donors: RequestDonor[], actor: AuthUser, doc: DonationRequestDoc, type: "donor_released" | "request_changed", title: string, body: string) {
  const people = donors.filter((d) => d.id !== actor.id);
  if (!people.length) return;
  await notificationService.notify(
    people.filter((d) => ObjectId.isValid(d.id)).map((d) => ({ userId: new ObjectId(d.id), type, title, body, link: `/donation-requests/${doc._id}` })),
  );
  inBackground("donor update email", () => emailAboutRequest(people.map((d) => d.email), doc, title, body));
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
  withRequesterImage((await (await requestsCol()).find({ requesterId: user._id }).sort(newestFirst).limit(3).toArray()).map(shape));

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
  if (input.unitsNeeded !== undefined && input.unitsNeeded < donorsOf(doc).length) {
    throw new AppError(409, `${donorsOf(doc).length} donors have already confirmed, so it can't be fewer bags`, "UNITS_TOO_LOW");
  }

  const { recipientDistrictId, recipientUpazilaId, ...rest } = input;
  // only checked when the date or time really changes, so an old request can still be edited
  const date = rest.donationDate ?? doc.donationDate;
  const time = rest.donationTime ?? doc.donationTime;
  if (date !== doc.donationDate || time !== doc.donationTime) {
    if (date < dhakaDate()) throw new AppError(400, "Donation date can't be in the past", "VALIDATION_ERROR");
    if (!isLaterToday(date, time)) throw new AppError(400, "Pick a time later than now", "VALIDATION_ERROR");
  }
  const set: Partial<DonationRequestDoc> = { ...rest, updatedAt: new Date() };
  if (recipientDistrictId || recipientUpazilaId) {
    Object.assign(set, location(recipientDistrictId ?? doc.recipientDistrictId, recipientUpazilaId ?? ""));
  }
  const updated = await (await requestsCol()).findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: "after" });
  if (!updated) throw new AppError(404, "Donation request not found", "NOT_FOUND");

  // donors who already said yes need to know when the time or place moves
  const moved =
    updated.donationDate !== doc.donationDate ||
    updated.donationTime !== doc.donationTime ||
    updated.hospitalName !== doc.hospitalName ||
    updated.recipientUpazilaId !== doc.recipientUpazilaId;
  if (moved && donorsOf(updated).length) {
    await tellDonors(
      donorsOf(updated),
      user,
      updated,
      "request_changed",
      "The donation details changed",
      `The ${updated.bloodGroup} donation for ${updated.recipientName} is now at ${updated.hospitalName}, ${readableDateTime(updated.donationDate, updated.donationTime)}.`,
    );
  }
  return shape(updated);
}

async function remove(user: AuthUser, id: ObjectId) {
  const doc = await findOr404(id);
  assertOwnerOrAdmin(user, doc, "delete");
  // a finished donation leaves every list but stays in the donor's history and certificate
  if (doc.status === "done") await archive(doc, "deleted", user);
  await (await requestsCol()).deleteOne({ _id: id });
  if (doc.status !== "canceled" && donorsOf(doc).length) {
    await tellDonors(donorsOf(doc), user, doc, "donor_released", "A request you were donating for was removed", `The ${doc.bloodGroup} request for ${doc.recipientName} on ${readableDateTime(doc.donationDate, doc.donationTime)} was deleted. You don't need to go.`);
  }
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
  const people = new Set([doc.requesterId.toHexString(), ...donorsOf(doc).map((d) => d.id)]);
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
 * - the requester: inprogress -> done or canceled (the two buttons on their table),
 *   or back to pending when the donor didn't come
 * - anyone else: 403
 * the requester marking it done also confirms it happened, with an optional thank-you note
 */
async function changeStatus(user: AuthUser, id: ObjectId, status: RequestStatus, note?: string) {
  const doc = await findOr404(id);
  const manager = user.role === "admin" || user.role === "volunteer";
  const owner = isOwner(user, doc);

  if (!manager) {
    if (!owner) {
      throw new AppError(403, "Only the requester, a volunteer or an admin can change this status", "NOT_OWNER");
    }
    if (doc.status !== "inprogress" || !["done", "canceled", "pending"].includes(status)) {
      throw new AppError(409, "A request can only be marked done or canceled while it is in progress", "BAD_TRANSITION");
    }
  }
  if (doc.status === status) {
    const label = { pending: "pending", inprogress: "in progress", done: "done", canceled: "canceled" }[status];
    throw new AppError(409, `This request is already ${label}`, "SAME_STATUS");
  }

  // staff moving a finished donation back: the donor keeps it in their history
  if (doc.status === "done") await archive(doc, "reopened", user);

  const now = new Date();
  const confirm = status === "done" && owner;
  const thanked = confirm && Boolean(note);
  // the step times of the old status go, the new one gets its time
  const stale = ["doneAt", "thankedAt", "canceledAt"].filter(
    (k) => !(k === "doneAt" && status === "done") && !(k === "canceledAt" && status === "canceled") && !(k === "thankedAt" && thanked),
  );
  const update = {
    $set: {
      status,
      updatedAt: now,
      ...(status === "done" && { doneAt: now }),
      ...(status === "canceled" && { canceledAt: now }),
      ...(confirm && { confirmedByRequester: true, confirmedAt: now, ...(note && { thankYouNote: note, thankedAt: now }) }),
    },
    $push: { statusHistory: { status, at: now, by: user.id } },
    $unset: {
      ...Object.fromEntries(stale.map((k) => [k, "" as const])),
      // back to pending means nobody is coming any more
      ...(status === "pending" && { donor: "" as const, donors: "" as const }),
    },
  };
  // the status in the filter stops two people changing it at the same moment
  const updated = await (await requestsCol()).findOneAndUpdate({ _id: id, status: doc.status }, update, {
    returnDocument: "after",
  });
  if (!updated) throw new AppError(409, "This request was just changed by someone else, reload and try again", "CONFLICT");
  if (status === "done") for (const d of donorsOf(updated)) await recordDonation(d.id, updated.donationDate);
  if (status === "done" || status === "canceled") await notifyClosed(user, updated, status);
  if (status === "pending" && donorsOf(doc).length) {
    await tellDonors(
      donorsOf(doc),
      user,
      doc,
      "donor_released",
      "You're no longer needed for this request",
      `The ${doc.bloodGroup} request for ${doc.recipientName} is looking for a donor again, so you don't need to go. Thank you for offering.`,
    );
  }
  return shape(updated);
}

export interface DonateWarning {
  code: "NOT_ELIGIBLE" | "NOT_COMPATIBLE";
  message: string;
}

// things the donor should know before saying yes: not rested 90 days yet, or a blood group that
// doesn't suit the patient. they are warnings, not a block: the confirm modal shows them
function donateWarnings(user: AuthUser, doc: DonationRequestDoc): DonateWarning[] {
  const { lastDonatedAt, bloodGroup } = user.doc;
  const warnings: DonateWarning[] = [];
  if (!isEligible(lastDonatedAt)) {
    const next = nextEligibleDate(lastDonatedAt)!;
    warnings.push({ code: "NOT_ELIGIBLE", message: `You donated recently. Doctors advise waiting until ${readableDateTime(next)}` });
  }
  if (bloodGroup && !CAN_RECEIVE_FROM[doc.bloodGroup].includes(bloodGroup)) {
    warnings.push({
      code: "NOT_COMPATIBLE",
      message: `A ${doc.bloodGroup} patient usually needs ${CAN_RECEIVE_FROM[doc.bloodGroup].join(", ")}. Your group is ${bloodGroup}`,
    });
  }
  return warnings;
}

// details page "Donate" button: the first donor moves it pending -> inprogress, as the brief says.
// with more bags, more donors can still join while it is in progress ("1 of 2 donors confirmed")
async function donate(user: AuthUser, id: ObjectId) {
  assertProfileComplete(user);
  const doc = await findOr404(id);
  if (isOwner(user, doc)) {
    throw new AppError(403, "You can't donate to your own request", "OWN_REQUEST");
  }
  if (isDonorOf(user, doc)) throw new AppError(409, "You already confirmed for this request", "ALREADY_DONOR");
  const units = doc.unitsNeeded ?? 1;
  const donors = donorsOf(doc);
  const open = doc.status === "pending" || (doc.status === "inprogress" && donors.length < units);
  if (!open || donors.length >= units) {
    throw new AppError(409, "Someone is already donating for this request", "NOT_PENDING");
  }
  const warnings = donateWarnings(user, doc);

  const now = new Date();
  const me: RequestDonor = { id: user.id, name: user.name, email: user.email, at: now };
  const all = [...donors, me];
  const first = doc.status === "pending";
  // updatedAt in the filter: if someone else changed it in between, nothing is written
  const updated = await (await requestsCol()).findOneAndUpdate(
    { _id: id, status: doc.status, updatedAt: doc.updatedAt },
    {
      $set: {
        donors: all,
        donor: { id: all[0].id, name: all[0].name, email: all[0].email },
        status: "inprogress" as const,
        updatedAt: now,
      },
      ...(first && { $push: { statusHistory: { status: "inprogress" as const, at: now, by: user.id } } }),
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    const fresh = await findOr404(id);
    if (donorsOf(fresh).length >= (fresh.unitsNeeded ?? 1) || !["pending", "inprogress"].includes(fresh.status)) {
      throw new AppError(409, "Someone is already donating for this request", "NOT_PENDING");
    }
    throw new AppError(409, "This request was just changed by someone else, reload and try again", "CONFLICT");
  }
  const progress = units > 1 ? ` (${all.length} of ${units} donors)` : "";
  await notificationService.notify([
    {
      userId: updated.requesterId,
      type: "donation_offer",
      title: "A donor is coming",
      body: `${user.name} will donate ${updated.bloodGroup} blood for ${updated.recipientName} on ${readableDateTime(updated.donationDate, updated.donationTime)}${progress}.`,
      link: `/donation-requests/${updated._id}`,
    },
  ]);
  inBackground("donor coming email", () => emailDonorComing(updated, user.doc));
  return { ...shape(updated), warnings };
}

const WITHDRAW_LABELS: Record<WithdrawReason, string> = {
  not_well: "isn't feeling well",
  cant_travel: "can't travel there",
  schedule: "has a clash in their schedule",
  other: "can't make it",
};

// "I can't make it": the donor steps back, the request looks for a donor again
async function withdraw(user: AuthUser, id: ObjectId, reason: WithdrawReason) {
  const doc = await findOr404(id);
  if (!isDonorOf(user, doc)) throw new AppError(403, "Only a donor of this request can step back", "NOT_DONOR");
  if (doc.status !== "pending" && doc.status !== "inprogress") {
    throw new AppError(409, `This request is already ${doc.status}`, "REQUEST_CLOSED");
  }
  const now = new Date();
  const left = donorsOf(doc).filter((d) => d.id !== user.id);
  // the last donor leaving opens it again, one of several leaving keeps it in progress
  const reopen = doc.status === "inprogress" && left.length === 0;
  const updated = await (await requestsCol()).findOneAndUpdate(
    { _id: id, status: doc.status, updatedAt: doc.updatedAt },
    {
      $set: {
        donors: left,
        updatedAt: now,
        ...(left.length && { donor: { id: left[0].id, name: left[0].name, email: left[0].email } }),
        ...(reopen && { status: "pending" as const }),
      },
      ...(!left.length && { $unset: { donor: "" as const } }),
      $push: {
        withdrawals: { donorId: user.id, name: user.name, reason, at: now },
        ...(reopen && { statusHistory: { status: "pending" as const, at: now, by: user.id } }),
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) throw new AppError(409, "This request was just changed by someone else, reload and try again", "CONFLICT");

  const body = `${user.name} ${WITHDRAW_LABELS[reason]}, so they can't donate for ${doc.recipientName}. The request is open for another donor.`;
  await notificationService.notify([
    { userId: doc.requesterId, type: "donor_withdrew", title: "A donor can't make it", body, link: `/donation-requests/${doc._id}` },
  ]);
  inBackground("donor withdrew email", () => emailAboutRequest([doc.requesterEmail], updated, "A donor can't make it", body));
  return shape(updated);
}

// the requester says thank you after someone else marked it done (or adds the note later)
async function confirm(user: AuthUser, id: ObjectId, note?: string) {
  const doc = await findOr404(id);
  if (!isOwner(user, doc)) throw new AppError(403, "Only the requester can confirm the donation", "NOT_OWNER");
  if (doc.status !== "done") throw new AppError(409, "Mark the request done first", "NOT_DONE");
  if (doc.confirmedByRequester && doc.thankYouNote) throw new AppError(409, "You already confirmed this donation", "ALREADY_CONFIRMED");
  const now = new Date();
  const updated = await (await requestsCol()).findOneAndUpdate(
    { _id: id },
    { $set: { confirmedByRequester: true, confirmedAt: doc.confirmedAt ?? now, updatedAt: now, ...(note && { thankYouNote: note, thankedAt: now }) } },
    { returnDocument: "after" },
  );
  if (!updated) throw new AppError(404, "Donation request not found", "NOT_FOUND");
  if (note) {
    await notificationService.notify(
      donorsOf(doc).map((d) => ({
        userId: d.id,
        type: "thank_you" as const,
        title: `${user.name} thanked you`,
        body: note,
        link: "/dashboard/profile",
      })),
    );
  }
  return shape(updated);
}

// donor home: open requests this person's blood suits, nearest first, then the soonest.
// open = pending, or in progress and still short of bags. not their own, not ones they joined
async function forMe(user: AuthUser, limit: number) {
  const me = user.doc;
  const group = me.bloodGroup as BloodGroup | undefined;
  const nextEligible = nextEligibleDate(me.lastDonatedAt);
  const reason = !group ? "no_blood_group" : me.available === false ? "unavailable" : !isEligible(me.lastDonatedAt) ? "not_eligible" : null;
  const meta = { reason, nextEligibleDate: reason === "not_eligible" ? nextEligible : null };
  if (reason) return { data: [], meta };

  const groups = (Object.keys(CAN_RECEIVE_FROM) as BloodGroup[]).filter((g) => CAN_RECEIVE_FROM[g].includes(group!));
  const district = me.districtId ?? "";
  const division = district ? geoService.neighbours(district) : [];
  const rows = await (await requestsCol())
    .aggregate<DonationRequestDoc & { _id: ObjectId }>([
      {
        $match: {
          bloodGroup: { $in: groups },
          requesterId: { $ne: user._id },
          $nor: [asDonor(user.id)],
          $and: [
            stillAheadFilter(),
            {
              $or: [
                { status: "pending" },
                { status: "inprogress", "donors.0": { $exists: true }, $expr: { $lt: [{ $size: { $ifNull: ["$donors", []] } }, { $ifNull: ["$unitsNeeded", 1] }] } },
              ],
            },
          ],
        },
      },
      {
        $addFields: {
          nearRank: { $cond: [{ $eq: ["$recipientDistrictId", district] }, 0, { $cond: [{ $in: ["$recipientDistrictId", division] }, 1, 2] }] },
        },
      },
      { $sort: { nearRank: 1, donationDate: 1, donationTime: 1, _id: 1 } },
      { $limit: limit },
    ])
    .toArray();
  const data = rows.map((doc) => {
    const units = doc.unitsNeeded ?? 1;
    const confirmed = donorsOf(doc).length;
    return {
      id: doc._id.toHexString(),
      bloodGroup: doc.bloodGroup,
      unitsNeeded: units,
      confirmedCount: confirmed,
      bagsStillNeeded: units - confirmed,
      hospitalName: doc.hospitalName,
      recipientDistrictId: doc.recipientDistrictId,
      recipientDistrict: doc.recipientDistrict,
      recipientUpazila: doc.recipientUpazila,
      donationDate: doc.donationDate,
      donationTime: doc.donationTime,
      urgency: doc.urgency ?? "normal",
      status: doc.status,
      near: (["district", "division", "other"] as const)[(doc as unknown as { nearRank: number }).nearRank],
    };
  });
  return { data, meta };
}

const REPORT_LABELS: Record<ReportReason, string> = {
  money: "Asking for money",
  fake: "Looks fake",
  filled: "Already filled",
  other: "Other",
};

// "report this request": lands in the admin's messages inbox, once per person per request
async function report(user: AuthUser, id: ObjectId, reason: ReportReason, note?: string) {
  const doc = await findOr404(id);
  if (isOwner(user, doc)) throw new AppError(403, "You can't report your own request", "OWN_REQUEST");
  const col = await contactCol();
  if (await col.findOne({ topic: "report", requestId: id, reporterId: user.id })) {
    throw new AppError(409, "You already reported this request", "ALREADY_REPORTED");
  }
  const text = `Report: ${REPORT_LABELS[reason]}. ${doc.bloodGroup} request for ${doc.recipientName} at ${doc.hospitalName}.${note ? `\n\n${note}` : ""}`;
  try {
    await col.insertOne({
      name: user.name,
      email: user.email,
      topic: "report",
      message: text,
      requestId: id,
      reporterId: user.id,
      reason,
      status: "new",
      createdAt: new Date(),
    });
  } catch (err) {
    // two clicks at once: the unique index keeps one
    if ((err as { code?: number }).code === 11000) throw new AppError(409, "You already reported this request", "ALREADY_REPORTED");
    throw err;
  }
  return { requestId: id.toHexString(), reason };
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
    // counts only, so the share page knows if one more donor is still needed
    unitsNeeded: doc.unitsNeeded ?? 1,
    confirmedCount: donorsOf(doc).length,
  };
}

// what the donor's certificate shows, only for the donor of a finished donation
async function certificate(user: AuthUser, id: ObjectId) {
  const live = await (await requestsCol()).findOne({ _id: id });
  // deleted, moved out of done by staff, or done again later with someone else:
  // the kept copy of the donation this person gave still makes the certificate
  const liveIsMine = live?.status === "done" && donorsOf(live).some((d) => d.id === user.id);
  const kept = liveIsMine ? null : await archivedFor(user, id);
  const doc = kept?.doc ?? live;
  if (!doc) throw new AppError(404, "Donation request not found", "NOT_FOUND");
  const mine = donorsOf(doc).find((d) => d.id === user.id);
  if (!mine) throw new AppError(403, "Only the donor can get this certificate", "NOT_DONOR");
  if (doc.status !== "done") throw new AppError(409, "The certificate is ready once the donation is marked done", "NOT_DONE");
  const completedAt = doc.statusHistory.filter((h) => h.status === "done").at(-1)?.at ?? doc.updatedAt;
  const hex = doc._id!.toHexString();
  return {
    certificateNo: `BB-${doc.donationDate.replaceAll("-", "")}-${hex.slice(-6).toUpperCase()}`,
    requestId: hex,
    donorName: mine.name,
    bloodGroup: doc.bloodGroup,
    donationDate: doc.donationDate,
    hospitalName: doc.hospitalName,
    district: doc.recipientDistrict,
    upazila: doc.recipientUpazila,
    recipientFirstName: doc.recipientName.split(" ")[0],
    completedAt,
    confirmedByRequester: doc.confirmedByRequester === true,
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
  withdraw,
  confirm,
  certificate,
  card,
  forMe,
  report,
};
