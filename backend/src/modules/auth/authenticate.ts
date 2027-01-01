import { AppError } from "../../shared/errors/app-error.js";
import "dotenv/config";
import type { FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import { roleSchema, type Role } from "./roles.js";

const secret = process.env.JWT_SECRET ?? "";
if (secret.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters");

export async function authenticate(req: FastifyRequest) {
  const header = req.headers.authorization;
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  if (!match) throw new AppError(401, "UNAUTHORIZED", "Bearer access token required");
  let payload: string | jwt.JwtPayload;
  try {
    payload = jwt.verify(match[1]!, secret);
  } catch {
    throw new AppError(401, "UNAUTHORIZED", "Access token is invalid or expired");
  }
  const role = typeof payload === "string" ? undefined : roleSchema.safeParse(payload.role).data;
  if (typeof payload === "string" || payload.type !== "access" || typeof payload.sub !== "string" || !payload.sub || !role) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid access token");
  }
  req.authUser = { id: payload.sub, role };
}

// Use after authenticate: { preHandler: [authenticate, requireRole("organizer")] }
export function requireRole(...roles: [Role, ...Role[]]) {
  return async (req: FastifyRequest) => {
    if (!req.authUser) throw new AppError(401, "UNAUTHORIZED", "Authentication required");
    if (!roles.includes(req.authUser.role)) {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to perform this action");
    }
  };
}

declare module "fastify" {
  interface FastifyRequest {
    authUser: { id: string; role: Role } | null;
  }
}
