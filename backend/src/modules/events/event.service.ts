import { prisma } from "../../shared/db/prisma.js";
import { conflict, forbidden, notFound, validationError } from "../../shared/errors/app-error.js";
import { assertVenueOwner } from "../venues/venue.service.js";

export type EventCursor = { startsAt: Date; id: string };

const eventSelect = {
  id: true,
  title: true,
  startsAt: true,
  status: true,
  queueEnabled: true,
  venue: { select: { id: true, name: true, city: true } },
} as const;

export async function createEvent(
  organizerId: string,
  data: { venueId: string; title: string; startsAt: Date; queueEnabled: boolean },
) {
  await assertVenueOwner(organizerId, data.venueId);
  return prisma.event.create({ data, select: eventSelect });
}

export async function publishEvent(organizerId: string, eventId: string, prices: Map<string, number>) {
  return prisma.$transaction(async (tx) => {
    const event = await tx.event.findUnique({ where: { id: eventId }, include: { venue: true } });
    if (!event) throw notFound("Event not found");
    if (event.venue.organizerId !== organizerId) throw forbidden("You do not own this event");
    if (event.startsAt <= new Date()) throw conflict("Event start time has passed");

    // Locking the venue blocks concurrent seat inserts, so every seat checked below gets copied.
    await tx.$queryRaw`SELECT id FROM venues WHERE id = ${event.venueId}::uuid FOR UPDATE`;

    // Of several concurrent publishes, only one matches the draft status.
    const published = await tx.event.updateMany({
      where: { id: eventId, status: "draft" },
      data: { status: "published" },
    });
    if (published.count !== 1) throw conflict("Only draft events can be published");

    const seats = await tx.seat.findMany({
      where: { venueId: event.venueId },
      distinct: ["category"],
      select: { category: true },
    });
    const categories = new Set(seats.map((seat) => seat.category));
    if (categories.size === 0) throw conflict("Venue has no seats");
    const missing = [...categories].filter((category) => !prices.has(category));
    if (missing.length) throw validationError(`Missing price for: ${missing.join(", ")}`);
    const unknown = [...prices.keys()].filter((category) => !categories.has(category));
    if (unknown.length) throw validationError(`Venue has no seats in: ${unknown.join(", ")}`);

    // One statement keeps large venues well inside the transaction timeout.
    const seatCount = await tx.$executeRaw`
      INSERT INTO event_seats (id, event_id, seat_id, price_cents)
      SELECT gen_random_uuid(), ${eventId}::uuid, s.id, p.price_cents
      FROM seats s
      JOIN unnest(${[...prices.keys()]}::text[], ${[...prices.values()]}::int[]) AS p(category, price_cents)
        ON p.category = s.category
      WHERE s.venue_id = ${event.venueId}::uuid`;

    const result = await tx.event.findUniqueOrThrow({ where: { id: eventId }, select: eventSelect });
    return { ...result, seatCount };
  });
}

export async function cancelEvent(organizerId: string, eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { venue: { select: { organizerId: true } } },
  });
  if (!event) throw notFound("Event not found");
  if (event.venue.organizerId !== organizerId) throw forbidden("You do not own this event");

  const cancelled = await prisma.event.updateMany({
    where: { id: eventId, status: "published", startsAt: { gt: new Date() } },
    data: { status: "cancelled" },
  });
  if (!cancelled.count) throw conflict("Only upcoming published events can be cancelled");
  return getEvent(eventId);
}

export async function listEvents(limit: number, cursor?: EventCursor) {
  const rows = await prisma.event.findMany({
    where: {
      status: "published",
      startsAt: { gt: new Date() },
      ...(cursor
        ? { OR: [{ startsAt: { gt: cursor.startsAt } }, { startsAt: cursor.startsAt, id: { gt: cursor.id } }] }
        : {}),
    },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    select: eventSelect,
  });
  const events = rows.slice(0, limit);
  return { events, next: rows.length > limit ? events.at(-1) : undefined };
}

export async function getEvent(id: string) {
  // Drafts are not public, so they look the same as missing events.
  const event = await prisma.event.findFirst({ where: { id, status: { not: "draft" } }, select: eventSelect });
  if (!event) throw notFound("Event not found");
  return event;
}

export async function getSeatMap(eventId: string) {
  const event = await getEvent(eventId);
  if (event.status === "cancelled") throw conflict("Event has been cancelled");
  const rows = await prisma.eventSeat.findMany({
    where: { eventId },
    orderBy: [{ seat: { section: "asc" } }, { seat: { rowLabel: "asc" } }, { seat: { seatNumber: "asc" } }],
    select: {
      id: true,
      priceCents: true,
      status: true,
      seat: { select: { section: true, rowLabel: true, seatNumber: true, category: true } },
    },
  });
  return rows.map(({ seat, ...eventSeat }) => ({ ...eventSeat, ...seat }));
}
