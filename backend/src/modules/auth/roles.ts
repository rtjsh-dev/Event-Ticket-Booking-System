import { z } from "zod";

// Keep in sync with the Role enum in prisma/schema.prisma.
export const roleSchema = z.enum(["customer", "organizer"]);
export type Role = z.infer<typeof roleSchema>;
