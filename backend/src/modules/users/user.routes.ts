import type { FastifyInstance } from "fastify";
import { authenticate } from "../auth/authenticate.js";
import { deleteMeHandler, getMeHandler, updateMeHandler } from "./user.controller.js";

export default async function userRoutes(app: FastifyInstance) {
  app.get("/me", { preHandler: authenticate }, getMeHandler);
  app.patch("/me", { preHandler: authenticate }, updateMeHandler);
  app.delete("/me", { preHandler: authenticate }, deleteMeHandler);
}