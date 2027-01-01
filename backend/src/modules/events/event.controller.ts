import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { validationError } from "../../shared/errors/app-error.js";
import { cancelEvent, createEvent, getEvent, getSeatMap, listEvents, publishEvent, type EventCursor } from "./event.service.js";

const idParams = z.object({ id: z.uuid() });
const createBody = z.strictObject({
  venueId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value))
    .refine((date) => date > new Date(), { message: "Must be in the future" }),
  queueEnabled: z.boolean().default(false),
});
const publishBody = z.strictObject({
  // Seat category -> price in cents
  prices: z.record(z.string(), z.int().min(0).max(100_000_000)),
});
const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

const encodeCursor = (cursor: EventCursor) =>
  Buffer.from(JSON.stringify([cursor.startsAt.toISOString(), cursor.id])).toString("base64url");

function decodeCursor(value: string): EventCursor {
  try {
    const [startsAt, id] = cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString()));
    return { startsAt: new Date(startsAt), id };
  } catch {
    throw validationError("Invalid cursor");
  }
}

export async function createEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const event = await createEvent(req.authUser!.id, createBody.parse(req.body));
  return reply.code(201).send(event);
}

export async function publishEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = idParams.parse(req.params);
  const { prices } = publishBody.parse(req.body);
  return reply.send(await publishEvent(req.authUser!.id, id, new Map(Object.entries(prices))));
}

export async function cancelEventHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = idParams.parse(req.params);
  return reply.send(await cancelEvent(req.authUser!.id, id));
}

export async function listEventsHandler(req: FastifyRequest, reply: FastifyReply) {
  const { limit, cursor } = listQuery.parse(req.query);
  const { events, next } = await listEvents(limit, cursor === undefined ? undefined : decodeCursor(cursor));
  return reply.send({ events, nextCursor: next ? encodeCursor(next) : null });
}

export async function getEventHandler(req: FastifyRequest, reply: FastifyReply) {
  return reply.send(await getEvent(idParams.parse(req.params).id));
}

export async function getSeatMapHandler(req: FastifyRequest, reply: FastifyReply) {
  return reply.send({ seats: await getSeatMap(idParams.parse(req.params).id) });
}
