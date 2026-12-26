import "dotenv/config";
import type { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";

const secret = process.env.JWT_SECRET ?? "";
if (secret.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters");

export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization;
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return reply.code(401).send({ error: "UNAUTHORIZED", message: "Bearer access token required" });
  try {
    const payload = jwt.verify(match[1]!, secret);
    if (typeof payload === "string" || payload.type !== "access" || !payload.sub || typeof payload.role !== "string") {
      return reply.code(401).send({ error: "UNAUTHORIZED", message: "Invalid access token" });
    }
    req.authUser = { id: payload.sub, role: payload.role };
  } catch {
    return reply.code(401).send({ error: "UNAUTHORIZED", message: "Access token is invalid or expired" });
  }
}

declare module "fastify" {
  interface FastifyRequest {
    authUser: { id: string; role: string } | null;
  }
}