import type { FastifyInstance } from "fastify";
import { authenticate, requireRole } from "../auth/authenticate.js";
import {
  createEventHandler, getEventHandler, getSeatMapHandler, listEventsHandler, publishEventHandler,
} from "./event.controller.js";

export default async function eventRoutes(app: FastifyInstance) {
  const organizerOnly = { preHandler: [authenticate, requireRole("organizer")] };
  app.post("/", organizerOnly, createEventHandler);
  app.post("/:id/publish", organizerOnly, publishEventHandler);
  app.get("/", listEventsHandler);
  app.get("/:id", getEventHandler);
  app.get("/:id/seats", getSeatMapHandler);
}
