import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import * as argon2 from "@node-rs/argon2";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma } from "../../shared/db/prisma.js";
import type { Role } from "./roles.js";

const accessTtlSeconds = 15 * 60;
const refreshTtlSeconds = 30 * 24 * 60 * 60;
const secret = process.env.JWT_SECRET ?? "";
if (secret.length < 32) {
  throw new Error("JWT_SECRET must be set to at least 32 characters");
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const safeUser = (user: AuthUser) => ({
  id: user.id,
  email: user.email,
  username: user.username,
  role: user.role,
  createdAt: user.createdAt,
});

type AuthUser = { id: string; email: string; username: string; role: Role; createdAt: Date };

async function issueTokens(user: AuthUser) {
  const { accessToken, refreshToken } = makeTokenPair(user);
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + refreshTtlSeconds * 1000),
    },
  });
  return {
    user: safeUser(user),
    accessToken,
    refreshToken,
    tokenType: "Bearer" as const,
    expiresIn: accessTtlSeconds,
  };
}

function makeTokenPair(user: AuthUser) {
  const accessToken = jwt.sign({ sub: user.id, role: user.role, type: "access" }, secret, {
    expiresIn: accessTtlSeconds,
    jwtid: randomUUID(),
  });
  const refreshToken = jwt.sign({ sub: user.id, type: "refresh" }, secret, {
    expiresIn: refreshTtlSeconds,
    jwtid: randomUUID(),
  });
  return { accessToken, refreshToken };
}

export async function register(input: { username: string; email: string; password: string; role: Role }) {
  const passwordHash = await argon2.hash(input.password);
  const user = await prisma.user.create({
    data: { username: input.username, email: input.email.toLowerCase(), passwordHash, role: input.role },
  });
  return issueTokens(user);
}

export async function login(input: { identifier: string; password: string }) {
  const identifier = input.identifier.toLowerCase();
  const user = await prisma.user.findFirst({
    where: { OR: [{ email: identifier }, { username: identifier }] },
  });
  if (!user) return null;

  if (user.passwordHash.startsWith("$2")) {
    if (!(await bcrypt.compare(input.password, user.passwordHash))) return null;
    // Only upgrade the exact hash verified above, even during concurrent logins.
    await prisma.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash },
      data: { passwordHash: await argon2.hash(input.password) },
    });
  } else if (!user.passwordHash.startsWith("$argon2id$") || !(await argon2.verify(user.passwordHash, input.password))) {
    return null;
  }
  return issueTokens(user);
}

export async function rotateRefreshToken(token: string) {
  let claims: jwt.JwtPayload;
  try {
    const decoded = jwt.verify(token, secret);
    if (typeof decoded === "string" || decoded.type !== "refresh" || typeof decoded.sub !== "string") return null;
    claims = decoded;
  } catch {
    return null;
  }

  const oldHash = hashToken(token);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.refreshToken.findUnique({ where: { tokenHash: oldHash }, include: { user: true } });
    if (!existing || existing.revokedAt || existing.expiresAt <= new Date() || existing.userId !== claims.sub) return null;
    const revoked = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { revokedAt: new Date() },
    });
    if (revoked.count !== 1) return null;
    const tokens = makeTokenPair(existing.user);
    await tx.refreshToken.create({
      data: {
        userId: existing.user.id,
        tokenHash: hashToken(tokens.refreshToken),
        expiresAt: new Date(Date.now() + refreshTtlSeconds * 1000),
      },
    });
    return {
      user: safeUser(existing.user),
      ...tokens,
      tokenType: "Bearer" as const,
      expiresIn: accessTtlSeconds,
    };
  });
}

export async function revokeRefreshToken(token: string | undefined) {
  if (!token) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export { safeUser };