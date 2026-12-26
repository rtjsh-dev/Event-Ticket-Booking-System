import type { FastifyInstance } from "fastify";
import { registerHandler, loginHandler, logoutHandler, refreshHandler } from "./auth.controller.js";

export default async function authRoutes(app: FastifyInstance) {
  app.post("/register", registerHandler);
  app.post("/login", loginHandler);
  app.post("/refresh", refreshHandler);
  app.post("/logout", logoutHandler);
}
