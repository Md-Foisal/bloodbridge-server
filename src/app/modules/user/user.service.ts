import type { ObjectId } from "mongodb";
import { requestArchiveCol, requestsCol, usersCol } from "../../config/collections.js";
import { AppError } from "../../utils/AppError.js";
import { geoService } from "../geo/geo.service.js";
import { asDonor } from "../request/request.utils.js";
import type { DonationRequestDoc } from "../request/request.interface.js";
import type { MyDonation, UserDoc } from "./user.interface.js";
import type { UpdateMeInput } from "./user.validation.js";

async function updateMe(user: UserDoc, input: UpdateMeInput) {
  const { districtId, upazilaId, ...rest } = input;
  const set: Partial<UserDoc> = { ...rest, updatedAt: new Date() };

  // upazila alone has to belong to the district the user already has
  if (districtId || upazilaId) {
    const place = geoService.resolve(districtId ?? user.districtId ?? "", upazilaId ?? "");
    if (!place.ok) throw new AppError(400, place.error, "INVALID_LOCATION");
    Object.assign(set, {
      districtId: place.district.id,
      district: place.district.name,
      upazilaId: place.upazila.id,
      upazila: place.upazila.name,
    });
  }

  const users = await usersCol();
  const updated = await users.findOneAndUpdate({ _id: user._id as ObjectId }, { $set: set }, { returnDocument: "after" });
  if (!updated) throw new AppError(404, "User not found", "NOT_FOUND");
  return updated;
}

// numbers for the profile: donations really made and requests created
async function counts(user: UserDoc) {
  const col = await requestsCol();
  const me = asDonor(user._id.toHexString());
  // finished donations, live or kept after a delete or reopen, each request once
  const [liveDone, keptDone, requestsCreated] = await Promise.all([
    col.distinct("_id", { ...me, status: "done" }),
    (await requestArchiveCol()).distinct("requestId", { ...(me as object), status: "done" }),
    col.countDocuments({ requesterId: user._id }),
  ]);
  const donationsCount = new Set([...liveDone, ...keptDone].map((id) => String(id))).size;
  return { donationsCount, requestsCreated };
}

// every request this user donated to or is on the way to, for the profile timeline
async function donations(user: UserDoc): Promise<MyDonation[]> {
  const me = asDonor(user._id.toHexString());
  const [live, kept] = await Promise.all([
    (await requestsCol()).find({ ...me, status: { $in: ["inprogress", "done"] } }).toArray(),
    (await requestArchiveCol()).find({ ...(me as object), status: "done" }).sort({ archivedAt: -1 }).toArray(),
  ]);
  // a kept copy only fills in when the live request is gone or no longer done/inprogress
  const seen = new Set(live.map((d) => d._id.toHexString()));
  const docs = [
    ...live.map((doc) => ({ doc, id: doc._id.toHexString(), archived: false })),
    ...kept.flatMap((copy) => {
      const id = copy.requestId.toHexString();
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ doc: copy, id, archived: true }];
    }),
  ].sort(
    (a, b) =>
      b.doc.donationDate.localeCompare(a.doc.donationDate) || b.doc.donationTime.localeCompare(a.doc.donationTime) || b.id.localeCompare(a.id),
  );
  const lastAt = (doc: DonationRequestDoc, status: string) => doc.statusHistory?.filter((h) => h.status === status).at(-1)?.at ?? null;

  return docs.map(({ doc, id, archived }) => ({
    requestId: id,
    donationDate: doc.donationDate,
    donationTime: doc.donationTime,
    hospitalName: doc.hospitalName,
    recipientDistrict: doc.recipientDistrict,
    recipientUpazila: doc.recipientUpazila,
    recipientName: doc.recipientName,
    recipientFirstName: doc.recipientName.trim().split(/\s+/)[0],
    bloodGroup: doc.bloodGroup,
    urgency: doc.urgency ?? "normal",
    status: doc.status as "inprogress" | "done",
    unitsNeeded: doc.unitsNeeded ?? 1,
    confirmedByRequester: doc.status === "done" && doc.confirmedByRequester === true,
    thankYouNote: doc.status === "done" ? (doc.thankYouNote ?? null) : null,
    // the request itself was deleted or reopened, this is the kept copy
    archived,
    acceptedAt: lastAt(doc, "inprogress"),
    completedAt: doc.status === "done" ? lastAt(doc, "done") : null,
    requestCreatedAt: doc.createdAt,
  }));
}

export const userService = { updateMe, counts, donations };
