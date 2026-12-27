import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { registerHandler, loginHandler, logoutHandler, refreshHandler } from "./auth.controller.js";

export default async function authRoutes(app: FastifyInstance) {
  // Counts are per IP and held in memory, so each server process has its own.
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, context) => ({
      statusCode: context.statusCode,
      error: "RATE_LIMITED",
      message: `Too many requests, try again in ${context.after}`,
    }),
  });

  app.post("/register", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, registerHandler);
  app.post("/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, loginHandler);
  app.post("/refresh", refreshHandler);
  app.post("/logout", logoutHandler);
}
