import { prisma } from "../../shared/db/prisma.js";
import { conflict, forbidden, notFound } from "../../shared/errors/app-error.js";

type SeatRow = { section: string; rowLabel: string; category: string; firstSeat: number; seatCount: number };

export async function assertVenueOwner(organizerId: string, venueId: string) {
  const venue = await prisma.venue.findUnique({ where: { id: venueId } });
  if (!venue) throw notFound("Venue not found");
  if (venue.organizerId !== organizerId) throw forbidden("You do not own this venue");
}

export function createVenue(organizerId: string, data: { name: string; city: string }) {
  return prisma.venue.create({ data: { ...data, organizerId }, select: { id: true, name: true, city: true } });
}

export async function addSeats(organizerId: string, venueId: string, rows: SeatRow[]) {
  await assertVenueOwner(organizerId, venueId);
  const data = rows.flatMap(({ firstSeat, seatCount, ...row }) =>
    Array.from({ length: seatCount }, (_, i) => ({ ...row, venueId, seatNumber: firstSeat + i })),
  );
  try {
    return (await prisma.seat.createMany({ data })).count;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw conflict("One or more of these seats already exist; no seats were added");
    }
    throw error;
  }
}
