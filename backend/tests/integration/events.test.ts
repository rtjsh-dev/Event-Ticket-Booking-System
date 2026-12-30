import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import jwt from "jsonwebtoken";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import apiV1 from "../../src/api-v1.js";
import { prisma } from "../../src/shared/db/prisma.js";
import { resetDatabase } from "./reset-database.js";

let app: FastifyInstance;
let organizer: string;
let otherOrganizer: string;
let customer: string;

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const prices = { VIP: 5000, regular: 2000 };

async function createUser(username: string, role: "customer" | "organizer") {
  const user = await prisma.user.create({
    data: { username, email: `${username}@example.com`, passwordHash: "unused", role },
  });
  return jwt.sign({ sub: user.id, role, type: "access" }, process.env.JWT_SECRET!, { expiresIn: 60 });
}

const get = (path: string) => app.inject({ method: "GET", url: `/api/v1${path}` });
const post = (path: string, token: string | null, payload: object) =>
  app.inject({
    method: "POST",
    url: `/api/v1${path}`,
    payload,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

async function createVenue(withSeats = true): Promise<string> {
  const venue = await post("/venues", organizer, { name: "City Hall", city: "Kathmandu" });
  expect(venue.statusCode).toBe(201);
  const { id } = venue.json();
  if (withSeats) {
    const seats = await post(`/venues/${id}/seats`, organizer, {
      rows: [
        { section: "Main", rowLabel: "A", category: "VIP", seatCount: 2 },
        { section: "Main", rowLabel: "B", category: "regular", seatCount: 3 },
      ],
    });
    expect(seats.statusCode).toBe(201);
    expect(seats.json()).toEqual({ created: 5 });
  }
  return id;
}

async function createEvent(venueId: string, input: object = {}): Promise<string> {
  const response = await post("/events", organizer, { venueId, title: "Concert", startsAt: inDays(7), ...input });
  expect(response.statusCode).toBe(201);
  expect(response.json().status).toBe("draft");
  return response.json().id;
}

beforeEach(async () => {
  await resetDatabase();
  organizer = await createUser("organizer", "organizer");
  otherOrganizer = await createUser("other_organizer", "organizer");
  customer = await createUser("customer", "customer");
  app = Fastify();
  app.decorateRequest("authUser", null);
  app.register(apiV1, { prefix: "/api/v1" });
  await app.ready();
});

afterEach(() => app.close());
afterAll(() => prisma.$disconnect());

describe("access", () => {
  it("allows only organizers to create, publish and cancel", async () => {
    for (const path of ["/venues", `/venues/${randomUUID()}/seats`, "/events", `/events/${randomUUID()}/publish`, `/events/${randomUUID()}/cancel`]) {
      const anonymous = await post(path, null, {});
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.json().error.code).toBe("UNAUTHORIZED");
      const denied = await post(path, customer, {});
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error.code).toBe("FORBIDDEN");
    }
  });

  it("stops organizers using each other's venues and events", async () => {
    const venueId = await createVenue();
    const eventId = await createEvent(venueId);
    const row = { section: "X", rowLabel: "X", category: "VIP", seatCount: 1 };
    const responses = [
      await post(`/venues/${venueId}/seats`, otherOrganizer, { rows: [row] }),
      await post("/events", otherOrganizer, { venueId, title: "Mine", startsAt: inDays(1) }),
      await post(`/events/${eventId}/publish`, otherOrganizer, { prices }),
    ];
    for (const response of responses) {
      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe("FORBIDDEN");
    }
  });
});

describe("venues", () => {
  it("adds no seats when any already exist", async () => {
    const venueId = await createVenue();
    const response = await post(`/venues/${venueId}/seats`, organizer, {
      rows: [{ section: "Main", rowLabel: "A", category: "VIP", firstSeat: 2, seatCount: 3 }],
    });
    expect(response.statusCode).toBe(409);
    expect(await prisma.seat.count()).toBe(5);
  });

  it("adds and publishes the maximum 5000 seats", async () => {
    const venueId = await createVenue(false);
    const rows = Array.from({ length: 5 }, (_, i) => ({ section: "S", rowLabel: `R${i}`, category: "VIP", seatCount: 1000 }));
    expect((await post(`/venues/${venueId}/seats`, organizer, { rows })).json()).toEqual({ created: 5000 });
    const eventId = await createEvent(venueId);
    const published = await post(`/events/${eventId}/publish`, organizer, { prices: { VIP: 100 } });
    expect(published.json().seatCount).toBe(5000);

    const tooMany = await post(`/venues/${venueId}/seats`, organizer, {
      rows: [...rows, { section: "T", rowLabel: "A", category: "VIP", seatCount: 1 }],
    });
    expect(tooMany.statusCode).toBe(400);
  });
});

describe("events", () => {
  it("rejects past dates, malformed JSON and unknown venues", async () => {
    const venueId = await createVenue(false);
    const past = await post("/events", organizer, { venueId, title: "Old", startsAt: inDays(-1) });
    expect(past.statusCode).toBe(400);
    expect(past.json().error.code).toBe("VALIDATION_ERROR");
    const malformed = await app.inject({
      method: "POST", url: "/api/v1/events", payload: "{",
      headers: { authorization: `Bearer ${organizer}`, "content-type": "application/json" },
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe("VALIDATION_ERROR");
    const unknown = await post("/events", organizer, { venueId: randomUUID(), title: "Lost", startsAt: inDays(1) });
    expect(unknown.statusCode).toBe(404);
  });

  it("hides drafts, then exposes the event and priced seat map once published", async () => {
    const eventId = await createEvent(await createVenue());
    expect((await get(`/events/${eventId}`)).statusCode).toBe(404);
    expect((await get(`/events/${eventId}/seats`)).statusCode).toBe(404);
    expect((await get("/events")).json()).toEqual({ events: [], nextCursor: null });

    const published = await post(`/events/${eventId}/publish`, organizer, { prices });
    expect(published.statusCode).toBe(200);
    expect(published.json()).toMatchObject({ status: "published", seatCount: 5 });

    expect((await get(`/events/${eventId}`)).json()).toMatchObject({ title: "Concert", venue: { city: "Kathmandu" } });
    const { seats } = (await get(`/events/${eventId}/seats`)).json();
    expect(seats.map((s: any) => [s.rowLabel, s.seatNumber, s.category, s.priceCents, s.status])).toEqual([
      ["A", 1, "VIP", 5000, "available"],
      ["A", 2, "VIP", 5000, "available"],
      ["B", 1, "regular", 2000, "available"],
      ["B", 2, "regular", 2000, "available"],
      ["B", 3, "regular", 2000, "available"],
    ]);
  });

  it("leaves the event a draft when prices do not match the venue's categories", async () => {
    const eventId = await createEvent(await createVenue());
    const missing = await post(`/events/${eventId}/publish`, organizer, { prices: { VIP: 5000 } });
    const unknown = await post(`/events/${eventId}/publish`, organizer, { prices: { ...prices, balcony: 1 } });
    const negative = await post(`/events/${eventId}/publish`, organizer, { prices: { ...prices, VIP: -1 } });
    expect([missing.statusCode, unknown.statusCode, negative.statusCode]).toEqual([400, 400, 400]);
    expect(await prisma.eventSeat.count()).toBe(0);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status).toBe("draft");
  });

  it("will not publish a venue without seats", async () => {
    const eventId = await createEvent(await createVenue(false));
    expect((await post(`/events/${eventId}/publish`, organizer, { prices })).statusCode).toBe(409);
  });

  it("publishes once when requests race", async () => {
    const eventId = await createEvent(await createVenue());
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => post(`/events/${eventId}/publish`, organizer, { prices })),
    );
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(await prisma.eventSeat.count()).toBe(5);
  });

  it("pages through events in start order, including equal start times", async () => {
    const venueId = await createVenue();
    const sameTime = inDays(3);
    const ids: string[] = [];
    for (const startsAt of [inDays(9), sameTime, sameTime, sameTime, inDays(1)]) {
      const id = await createEvent(venueId, { startsAt });
      await post(`/events/${id}/publish`, organizer, { prices });
      ids.push(id);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = (await get(`/events?limit=2${cursor ? `&cursor=${cursor}` : ""}`)).json();
      seen.push(...page.events.map((event: any) => event.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual([ids[4], ...ids.slice(1, 4).sort(), ids[0]]);
    expect((await get("/events?cursor=garbage")).statusCode).toBe(400);
  });
});

describe("event cancellation", () => {
  it("allows the owner to cancel once, keeping the public status and closing the seat map", async () => {
    const id = await createEvent(await createVenue());
    const path = `/events/${id}`;
    const cancel = (token: string) => post(`${path}/cancel`, token, {});
    expect((await cancel(organizer)).statusCode).toBe(409);
    expect((await post(`${path}/publish`, organizer, { prices })).statusCode).toBe(200);
    expect((await cancel(otherOrganizer)).statusCode).toBe(403);
    const results = await Promise.all([cancel(organizer), cancel(organizer)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    expect((await get(path)).json().status).toBe("cancelled");
    expect((await get("/events")).json().events).toEqual([]);
    expect((await get(`${path}/seats`)).statusCode).toBe(409);
    expect((await post(`${path}/publish`, organizer, { prices })).statusCode).toBe(409);
  });

  it("rejects missing events and events that have started", async () => {
    expect((await post(`/events/${randomUUID()}/cancel`, organizer, {})).statusCode).toBe(404);
    const id = await createEvent(await createVenue());
    await post(`/events/${id}/publish`, organizer, { prices });
    await prisma.event.update({ where: { id }, data: { startsAt: new Date(inDays(-1)) } });
    expect((await post(`/events/${id}/cancel`, organizer, {})).statusCode).toBe(409);
    expect((await get(`/events/${id}`)).json().status).toBe("published");
  });
});
