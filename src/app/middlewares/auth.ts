import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { config } from "../config/index.js";
import { usersCol } from "../config/collections.js";
import type { UserDoc } from "../modules/user/user.interface.js";
import { AppError } from "../utils/AppError.js";
import type { Role } from "../utils/constants.js";

export interface AuthUser {
  _id: ObjectId;
  id: string;
  name: string;
  email: string;
  role: Role;
  status: "active" | "blocked";
  doc: UserDoc;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// better auth's jwt plugin on the next.js app signs the token,
// here we only need its public keys. jose caches them
let jwks: { url: string; get: ReturnType<typeof createRemoteJWKSet> } | null = null;
function getJwks() {
  const url = `${config.clientUrl}/api/auth/jwks`;
  if (jwks?.url !== url) jwks = { url, get: createRemoteJWKSet(new URL(url)) };
  return jwks.get;
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * auth()                  -> any signed in user
 * auth("admin")           -> admin only
 * auth("admin", "volunteer")
 *
 * 1. Bearer token must be there and valid (signature, issuer, audience, expiry) -> else 401
 * 2. the user is loaded fresh from the db, so role and status are never taken from the token
 * 3. wrong role -> 403
 * 4. blocked users can still read, but every write is 403 BLOCKED
 */
const check =
  (roles: Role[], blockedMayWrite: boolean) =>
  async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new AppError(401, "Please log in to continue", "UNAUTHORIZED");
    }

    let userId: string;
    try {
      const { payload } = await jwtVerify(header.slice(7).trim(), getJwks(), {
        issuer: config.clientUrl,
        audience: config.clientUrl,
      });
      userId = String(payload.sub ?? payload.id ?? "");
    } catch {
      throw new AppError(401, "Your session has expired, please log in again", "INVALID_TOKEN");
    }
    if (!ObjectId.isValid(userId) || userId.length !== 24) {
      throw new AppError(401, "Your session is not valid, please log in again", "INVALID_TOKEN");
    }

    const doc = await (await usersCol()).findOne({ _id: new ObjectId(userId) });
    if (!doc) throw new AppError(401, "This account no longer exists", "INVALID_TOKEN");

    const user: AuthUser = {
      _id: doc._id,
      id: doc._id.toHexString(),
      name: doc.name,
      email: doc.email,
      role: doc.role ?? "donor",
      status: doc.status ?? "active",
      doc,
    };
    req.user = user;

    if (roles.length && !roles.includes(user.role)) {
      throw new AppError(403, "You don't have permission to do this", "FORBIDDEN");
    }
    if (user.status === "blocked" && !blockedMayWrite && !READ_METHODS.has(req.method)) {
      throw new AppError(403, "Your account is blocked, contact an admin", "BLOCKED");
    }
    next();
  };

export const auth = (...roles: Role[]) => check(roles, false);

// same checks, but a blocked user may still write. only for their own notifications,
// so they can read and clear the "your account is blocked" one
export const authEvenBlocked = (...roles: Role[]) => check(roles, true);

// for handlers after auth(): tells typescript the user is there
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw new AppError(401, "Please log in to continue", "UNAUTHORIZED");
  return req.user;
}
