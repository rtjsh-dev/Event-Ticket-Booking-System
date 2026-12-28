import "dotenv/config";
import type { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import { roleSchema, type Role } from "./roles.js";

const secret = process.env.JWT_SECRET ?? "";
if (secret.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters");

export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization;
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return reply.code(401).send({ error: "UNAUTHORIZED", message: "Bearer access token required" });
  try {
    const payload = jwt.verify(match[1]!, secret);
    const role = typeof payload === "string" ? undefined : roleSchema.safeParse(payload.role).data;
    if (typeof payload === "string" || payload.type !== "access" || !payload.sub || !role) {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Invalid access token" });
    }
    req.authUser = { id: payload.sub, role };
  } catch {
    return reply.code(401).send({ error: "UNAUTHORIZED", message: "Access token is invalid or expired" });
  }
}

// Use after authenticate: { preHandler: [authenticate, requireRole("organizer")] }
export function requireRole(...roles: [Role, ...Role[]]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.authUser) return reply.code(401).send({ error: "UNAUTHORIZED", message: "Authentication required" });
    if (!roles.includes(req.authUser.role)) {
      return reply.code(403).send({ error: "FORBIDDEN", message: "You do not have permission to perform this action" });
    }
  };
}

declare module "fastify" {
  interface FastifyRequest {
    authUser: { id: string; role: Role } | null;
  }
}