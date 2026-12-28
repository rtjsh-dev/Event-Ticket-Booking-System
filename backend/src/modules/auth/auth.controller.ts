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

const badBody = (reply: FastifyReply, error: z.ZodError) =>
  reply.code(400).send({ error: "INVALID_REQUEST", message: z.prettifyError(error) });

export async function registerHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = registerBody.safeParse(req.body);
  if (!parsed.success) return badBody(reply, parsed.error);
  try {
    const result = await register({
      ...parsed.data,
      username: parsed.data.username.toLowerCase(),
      email: parsed.data.email.toLowerCase(),
    });
    return reply.code(201).send(result);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return reply.code(409).send({ error: "ACCOUNT_EXISTS", message: "Email or username is already registered" });
    }
    throw error;
  }
}

export async function loginHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = loginBody.safeParse(req.body);
  if (!parsed.success) return badBody(reply, parsed.error);
  const result = await login({
    identifier: parsed.data.identifier ?? parsed.data.email ?? parsed.data.username!,
    password: parsed.data.password,
  });
  if (!result) return reply.code(401).send({ error: "INVALID_CREDENTIALS", message: "Invalid email/username or password" });
  return reply.send(result);
}

export async function refreshHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = refreshBody.safeParse(req.body);
  if (!parsed.success) return badBody(reply, parsed.error);
  const result = await rotateRefreshToken(parsed.data.refreshToken);
  if (!result) return reply.code(401).send({ error: "INVALID_REFRESH_TOKEN", message: "Refresh token is invalid or expired" });
  return reply.send(result);
}

export async function logoutHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = refreshBody.safeParse(req.body);
  if (!parsed.success) return badBody(reply, parsed.error);
  await revokeRefreshToken(parsed.data.refreshToken);
  return reply.code(204).send();
}
