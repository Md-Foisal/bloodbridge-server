import type { Filter, ObjectId } from "mongodb";
import { usersCol } from "../../config/collections.js";
import type { AuthUser } from "../../middlewares/auth.js";
import { AppError } from "../../utils/AppError.js";
import type { Role, UserStatus } from "../../utils/constants.js";
import { escapeRegex, paged, skipFor } from "../../utils/pagination.js";
import { notificationService } from "../notification/notification.service.js";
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
  // chip counts over everyone, whatever is filtered or searched, so the chips never move
  const [docs, total, facets] = await Promise.all([
    users.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor(query)).limit(query.limit).toArray(),
    users.countDocuments(filter),
    users
      .aggregate<{ byStatus: Array<{ _id: string; count: number }>; byRole: Array<{ _id: string; count: number }> }>([
        {
          $facet: {
            // old accounts with no status count as active, with no role as donor (same as the filters)
            byStatus: [{ $group: { _id: { $cond: [{ $eq: ["$status", "blocked"] }, "blocked", "active"] }, count: { $sum: 1 } } }],
            byRole: [{ $group: { _id: { $cond: [{ $in: ["$role", ["admin", "volunteer"]] }, "$role", "donor"] }, count: { $sum: 1 } } }],
          },
        },
      ])
      .next(),
  ]);
  const count = (rows: Array<{ _id: string; count: number }> | undefined, key: string) => rows?.find((r) => r._id === key)?.count ?? 0;
  const active = count(facets?.byStatus, "active");
  const blocked = count(facets?.byStatus, "blocked");
  const counts = {
    all: active + blocked,
    active,
    blocked,
    donor: count(facets?.byRole, "donor"),
    volunteer: count(facets?.byRole, "volunteer"),
    admin: count(facets?.byRole, "admin"),
  };
  return paged(docs.map(toPublicUser), total, query, { counts });
}

// an admin changing their own role or blocking themselves would lock them out
function notSelf(admin: AuthUser, id: ObjectId) {
  if (admin._id.equals(id)) throw new AppError(400, "You can't change your own account here", "SELF_CHANGE");
}

// returns the user before and after, so we only notify when something really changed
async function setField(id: ObjectId, set: Partial<UserDoc>) {
  const before = await (await usersCol()).findOneAndUpdate({ _id: id }, { $set: { ...set, updatedAt: new Date() } });
  if (!before) throw new AppError(404, "User not found", "NOT_FOUND");
  return { before: toPublicUser(before), after: toPublicUser({ ...before, ...set }) };
}

async function setStatus(admin: AuthUser, id: ObjectId, status: UserStatus) {
  notSelf(admin, id);
  const { before, after } = await setField(id, { status });
  if (before.status !== after.status) {
    await notificationService.notify([
      status === "blocked"
        ? {
            userId: id,
            type: "account_blocked",
            title: "Your account is blocked",
            body: "You can still look around, but you can't create requests, donate or edit your profile until an admin unblocks you.",
            link: "/dashboard/profile",
          }
        : {
            userId: id,
            type: "account_unblocked",
            title: "Your account is active again",
            body: "An admin unblocked your account. You can create requests and donate again.",
            link: "/dashboard",
          },
    ]);
  }
  return after;
}

async function setRole(admin: AuthUser, id: ObjectId, role: Role) {
  notSelf(admin, id);
  const { before, after } = await setField(id, { role });
  if (before.role !== after.role) {
    await notificationService.notify([
      {
        userId: id,
        type: "role_changed",
        title: `You are ${role === "admin" ? "an admin" : `a ${role}`} now`,
        body: `${admin.name} changed your role from ${before.role} to ${role}. Your dashboard shows the pages for your new role.`,
        link: "/dashboard",
      },
    ]);
  }
  return after;
}

export const adminService = { listUsers, setStatus, setRole };
