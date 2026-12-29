import { prisma } from "../../src/shared/db/prisma.js";

// Every other table references users, directly or indirectly.
export const resetDatabase = () => prisma.$executeRaw`TRUNCATE users CASCADE`;
