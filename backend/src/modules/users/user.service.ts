import { prisma } from "../../shared/db/prisma.js";

export async function getUser(id: string) {
  return prisma.user.findUnique({
    where: { id },
    select: { id: true, email: true, username: true, role: true, createdAt: true, updatedAt: true },
  });
}

export async function updateUser(id: string, data: { username?: string | undefined; email?: string | undefined }) {
  return prisma.user.update({
    where: { id },
    data: {
      ...(data.username === undefined ? {} : { username: data.username.toLowerCase() }),
      ...(data.email === undefined ? {} : { email: data.email.toLowerCase() }),
    },
    select: { id: true, email: true, username: true, role: true, createdAt: true, updatedAt: true },
  });
}

export async function deleteUser(id: string) {
  return prisma.user.deleteMany({ where: { id } });
}