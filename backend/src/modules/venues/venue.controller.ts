import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { addSeats, createVenue } from "./venue.service.js";

const maxSeatsPerRequest = 5000;
const label = z.string().trim().min(1).max(50);
const idParams = z.object({ id: z.uuid() });

const venueBody = z.strictObject({
  name: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100),
});
const seatsBody = z.strictObject({
  rows: z.array(z.strictObject({
    section: label,
    rowLabel: label,
    category: label,
    firstSeat: z.int().min(1).max(10_000).default(1),
    seatCount: z.int().min(1).max(1000),
  })).min(1).max(1000),
}).refine((body) => body.rows.reduce((sum, row) => sum + row.seatCount, 0) <= maxSeatsPerRequest, {
  message: `At most ${maxSeatsPerRequest} seats can be added per request`,
});

export async function createVenueHandler(req: FastifyRequest, reply: FastifyReply) {
  const venue = await createVenue(req.authUser!.id, venueBody.parse(req.body));
  return reply.code(201).send(venue);
}

export async function addSeatsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = idParams.parse(req.params);
  const { rows } = seatsBody.parse(req.body);
  return reply.code(201).send({ created: await addSeats(req.authUser!.id, id, rows) });
}
