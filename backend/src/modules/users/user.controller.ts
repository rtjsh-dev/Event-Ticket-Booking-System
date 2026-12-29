import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { deleteUser, getUser, updateUser } from "./user.service.js";

const updateBody = z.strictObject({
  username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_]+$/).optional(),
  email: z.email().max(254).optional(),
}).refine((value) => value.username !== undefined || value.email !== undefined, {
  message: "At least one field must be provided",
});

export async function getMeHandler(req: FastifyRequest, reply: FastifyReply) {
  const user = await getUser(req.authUser!.id);
  if (!user) return reply.code(404).send({ error: "USER_NOT_FOUND", message: "User not found" });
  return reply.send({ user });
}

export async function updateMeHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = updateBody.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: "INVALID_REQUEST", message: z.prettifyError(parsed.error) });
  try {
    const user = await updateUser(req.authUser!.id, parsed.data);
    return reply.send({ user });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return reply.code(409).send({ error: "ACCOUNT_EXISTS", message: "Email or username is already in use" });
    }
    // The account can be deleted while its access token is still valid.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2025") {
      return reply.code(404).send({ error: "USER_NOT_FOUND", message: "User not found" });
    }
    throw error;
  }
}

export async function deleteMeHandler(req: FastifyRequest, reply: FastifyReply) {
  try {
    const result = await deleteUser(req.authUser!.id);
    if (result.count === 0) return reply.code(404).send({ error: "USER_NOT_FOUND", message: "User not found" });
    return reply.code(204).send();
  } catch (error) {
    // Venues reference their organizer, so the database refuses the delete.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2003") {
      return reply.code(409).send({ error: "ACCOUNT_IN_USE", message: "Account owns venues and cannot be deleted" });
    }
    throw error;
  }
}