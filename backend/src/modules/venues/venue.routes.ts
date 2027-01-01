import type { FastifyInstance } from "fastify";
import { authenticate, requireRole } from "../auth/authenticate.js";
import { addSeatsHandler, createVenueHandler } from "./venue.controller.js";

export default async function venueRoutes(app: FastifyInstance) {
  const organizerOnly = { preHandler: [authenticate, requireRole("organizer")] };
  app.post("/", organizerOnly, createVenueHandler);
  app.post("/:id/seats", organizerOnly, addSeatsHandler);
}
