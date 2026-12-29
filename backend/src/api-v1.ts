import type { FastifyInstance } from "fastify";
import eventRoutes from "./modules/events/event.routes.js";
import venueRoutes from "./modules/venues/venue.routes.js";
import { errorHandler } from "./shared/errors/error-handler.js";

export default async function apiV1(app: FastifyInstance) {
  app.setErrorHandler(errorHandler);
  app.register(venueRoutes, { prefix: "/venues" });
  app.register(eventRoutes, { prefix: "/events" });
}
