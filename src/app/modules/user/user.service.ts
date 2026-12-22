import type { ObjectId } from "mongodb";
import { requestsCol, usersCol } from "../../config/collections.js";
import { AppError } from "../../utils/AppError.js";
import { geoService } from "../geo/geo.service.js";
import type { UserDoc } from "./user.interface.js";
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

// how many requests this person really donated to
async function donationsCount(userId: string) {
  return (await requestsCol()).countDocuments({ "donor.id": userId, status: "done" });
}

export const userService = { updateMe, donationsCount };
