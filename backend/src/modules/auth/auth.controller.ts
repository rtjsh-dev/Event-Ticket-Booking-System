import { AppError } from "../../shared/errors/app-error.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { login, register, revokeRefreshToken, rotateRefreshToken } from "./auth.service.js";
import { roleSchema } from "./roles.js";

const registerBody = z.strictObject({
  username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_]+$/),
  email: z.email().max(254),
  password: z.string().min(8).max(72),
  role: roleSchema.default("customer"),
});
const loginBody = z.strictObject({
  identifier: z.string().trim().min(1).max(254).optional(),
  email: z.email().max(254).optional(),
  username: z.string().trim().min(1).max(32).optional(),
  password: z.string().min(1).max(72),
}).refine((body) => Boolean(body.identifier || body.email || body.username), {
  message: "Email, username, or identifier is required",
});
const refreshBody = z.strictObject({ refreshToken: z.string().min(1) });

export async function registerHandler(req: FastifyRequest, reply: FastifyReply) {
  const body = registerBody.parse(req.body);
  try {
    const result = await register({
      ...body,
      username: body.username.toLowerCase(),
      email: body.email.toLowerCase(),
    });
    return reply.code(201).send(result);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new AppError(409, "ACCOUNT_EXISTS", "Email or username is already registered");
    }
    throw error;
  }
}

export async function loginHandler(req: FastifyRequest, reply: FastifyReply) {
  const body = loginBody.parse(req.body);
  const result = await login({
    identifier: body.identifier ?? body.email ?? body.username!,
    password: body.password,
  });
  if (!result) throw new AppError(401, "UNAUTHORIZED", "Invalid email/username or password");
  return reply.send(result);
}

export async function refreshHandler(req: FastifyRequest, reply: FastifyReply) {
  const body = refreshBody.parse(req.body);
  const result = await rotateRefreshToken(body.refreshToken);
  if (!result) throw new AppError(401, "UNAUTHORIZED", "Refresh token is invalid or expired");
  return reply.send(result);
}

export async function logoutHandler(req: FastifyRequest, reply: FastifyReply) {
  const body = refreshBody.parse(req.body);
  await revokeRefreshToken(body.refreshToken);
  return reply.code(204).send();
}
