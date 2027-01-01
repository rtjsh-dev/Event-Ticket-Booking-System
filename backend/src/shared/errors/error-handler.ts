import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AppError } from "./app-error.js";

export function errorHandler(error: FastifyError | Error, _req: FastifyRequest, reply: FastifyReply) {
  const send = (status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });

  if (error instanceof AppError) return send(error.statusCode, error.code, error.message);
  if (error instanceof z.ZodError) return send(400, "VALIDATION_ERROR", z.prettifyError(error));
  // Fastify's own request errors, such as malformed JSON.
  if ("statusCode" in error && error.statusCode && error.statusCode < 500) {
    return send(error.statusCode, error.statusCode === 400 ? "VALIDATION_ERROR" : error.code, error.message);
  }
  console.error(error);
  return send(500, "INTERNAL_ERROR", "Something went wrong");
}
