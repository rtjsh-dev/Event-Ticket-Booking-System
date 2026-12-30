import type { FastifyInstance } from "fastify";
import authRoutes from "./modules/auth/auth.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import eventRoutes from "./modules/events/event.routes.js";
import venueRoutes from "./modules/venues/venue.routes.js";
import { errorHandler } from "./shared/errors/error-handler.js";

export default async function apiV1(app: FastifyInstance) {
  app.setErrorHandler(errorHandler);
  app.register(authRoutes, { prefix: "/auth" });
  app.register(userRoutes, { prefix: "/users" });
  app.register(venueRoutes, { prefix: "/venues" });
  app.register(eventRoutes, { prefix: "/events" });
}
