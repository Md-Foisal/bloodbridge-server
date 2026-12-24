import type { ObjectId } from "mongodb";
import { requestsCol, usersCol } from "../../config/collections.js";
import { AppError } from "../../utils/AppError.js";
import { geoService } from "../geo/geo.service.js";
import { asDonor } from "../request/request.utils.js";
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
  const [donationsCount, requestsCreated] = await Promise.all([
    col.countDocuments({ ...asDonor(user._id.toHexString()), status: "done" }),
    col.countDocuments({ requesterId: user._id }),
  ]);
  return { donationsCount, requestsCreated };
}

// every request this user donated to or is on the way to, for the profile timeline
async function donations(user: UserDoc): Promise<MyDonation[]> {
  const docs = await (await requestsCol())
    .find({ ...asDonor(user._id.toHexString()), status: { $in: ["inprogress", "done"] } })
    .sort({ donationDate: -1, donationTime: -1, _id: -1 })
    .toArray();
  const lastAt = (doc: (typeof docs)[number], status: string) =>
    doc.statusHistory?.filter((h) => h.status === status).at(-1)?.at ?? null;

  return docs.map((doc) => ({
    requestId: doc._id.toHexString(),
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
    acceptedAt: lastAt(doc, "inprogress"),
    completedAt: doc.status === "done" ? lastAt(doc, "done") : null,
    requestCreatedAt: doc.createdAt,
  }));
}

export const userService = { updateMe, counts, donations };
