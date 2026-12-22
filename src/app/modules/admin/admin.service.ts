import type { Filter, ObjectId } from "mongodb";
import { usersCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import type { Role, UserStatus } from "../../utils/constants.js";
import { escapeRegex, paged, skipFor } from "../../utils/pagination.js";
import type { UserDoc } from "../user/user.interface.js";
import { toPublicUser } from "../user/user.utils.js";
import type { UserListQuery } from "./admin.interface.js";

async function listUsers(query: UserListQuery) {
  const filter: Filter<UserDoc> = {};
  // old accounts made before the status field count as active
  if (query.status === "active") filter.status = { $ne: "blocked" };
  if (query.status === "blocked") filter.status = "blocked";
  if (query.role === "donor") filter.role = { $nin: ["admin", "volunteer"] };
  else if (query.role) filter.role = query.role;
  if (query.search) {
    const re = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ name: re }, { email: re }];
  }

  const users = await usersCol();
  const [docs, total] = await Promise.all([
    users.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor(query)).limit(query.limit).toArray(),
    users.countDocuments(filter),
  ]);
  return paged(docs.map(toPublicUser), total, query);
}

// an admin changing their own role or blocking themselves would lock them out
function notSelf(admin: AuthUser, id: ObjectId) {
  if (admin._id.equals(id)) throw new AppError(400, "You can't change your own account here", "SELF_CHANGE");
}

async function setField(id: ObjectId, set: Partial<UserDoc>) {
  const updated = await (await usersCol()).findOneAndUpdate(
    { _id: id },
    { $set: { ...set, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!updated) throw new AppError(404, "User not found", "NOT_FOUND");
  return toPublicUser(updated);
}

async function setStatus(admin: AuthUser, id: ObjectId, status: UserStatus) {
  notSelf(admin, id);
  return setField(id, { status });
}

async function setRole(admin: AuthUser, id: ObjectId, role: Role) {
  notSelf(admin, id);
  return setField(id, { role });
}

export const adminService = { listUsers, setStatus, setRole };
