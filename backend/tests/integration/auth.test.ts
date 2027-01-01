import bcrypt from "bcryptjs";
import apiV1 from "../../src/api-v1.js";
import { errorHandler } from "../../src/shared/errors/error-handler.js";
import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import jwt from "jsonwebtoken";
import { afterAll, beforeEach, afterEach, describe, expect, it } from "vitest";
import { authenticate, requireRole } from "../../src/modules/auth/authenticate.js";
import { prisma } from "../../src/shared/db/prisma.js";
import { resetDatabase } from "./reset-database.js";

const ada = { username: "Ada_Lovelace", email: "ADA@example.com", password: "correct horse battery" };
const grace = { username: "grace", email: "grace@example.com", password: "another long password" };

let app: FastifyInstance;

const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });
const me = (method: "GET" | "PATCH" | "DELETE", token: string, payload?: object) =>
  app.inject({
    method,
    url: "/api/v1/users/me",
    headers: { authorization: `Bearer ${token}` },
    ...(payload ? { payload } : {}),
  });

async function register(input: object) {
  const response = await post("/api/v1/auth/register", input);
  expect(response.statusCode).toBe(201);
  return response.json();
}

beforeEach(async () => {
  await resetDatabase();
  app = Fastify();
  app.decorateRequest("authUser", null);
  app.setErrorHandler(errorHandler);
  app.register(apiV1, { prefix: "/api/v1" });
  app.get("/organizer-only", { preHandler: [authenticate, requireRole("organizer")] }, async () => ({ ok: true }));
  await app.ready();
});

afterEach(() => app.close());
afterAll(() => prisma.$disconnect());

describe("accounts", () => {
  it("stores a normalized customer with a hashed password and hashed refresh token", async () => {
    const body = await register(ada);
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: body.user.id },
      include: { refreshTokens: true },
    });
    expect(stored).toMatchObject({ username: "ada_lovelace", email: "ada@example.com", role: "customer" });
    expect(stored.passwordHash.startsWith("$argon2id$")).toBe(true);
    expect(stored.passwordHash).not.toContain(ada.password);
    expect(stored.refreshTokens).toHaveLength(1);
    expect(stored.refreshTokens[0]!.tokenHash).not.toBe(body.refreshToken);
    expect(JSON.stringify(body)).not.toContain(stored.passwordHash);
  });

  it("upgrades bcrypt only after successful login and accepts the upgraded password", async () => {
    const passwordHash = await bcrypt.hash(grace.password, 4);
    const { id } = await prisma.user.create({
      data: { username: grace.username, email: grace.email, passwordHash },
    });
    const stored = () => prisma.user.findUniqueOrThrow({ where: { id } });
    const login = (password: string) => post("/api/v1/auth/login", { email: grace.email, password });
    expect((await login("wrong")).statusCode).toBe(401);
    expect((await stored()).passwordHash).toBe(passwordHash);
    expect((await login(grace.password)).statusCode).toBe(200);
    expect((await stored()).passwordHash.startsWith("$argon2id$")).toBe(true);
    expect((await login(grace.password)).statusCode).toBe(200);
  });

  it("rejects a taken email or username regardless of case", async () => {
    await register(ada);
    const sameEmail = await post("/api/v1/auth/register", { ...grace, email: "ada@EXAMPLE.com" });
    const sameUsername = await post("/api/v1/auth/register", { ...grace, username: "ADA_LOVELACE" });
    expect([sameEmail.statusCode, sameUsername.statusCode]).toEqual([409, 409]);
    expect(await prisma.user.count()).toBe(1);
  });

  it("logs in by email or username and rejects a wrong password", async () => {
    await register(ada);
    expect((await post("/api/v1/auth/login", { email: ada.email, password: ada.password })).statusCode).toBe(200);
    expect((await post("/api/v1/auth/login", { username: ada.username, password: ada.password })).statusCode).toBe(200);
    expect((await post("/api/v1/auth/login", { email: ada.email, password: "wrong" })).statusCode).toBe(401);
  });

  it("enforces the stored role after login", async () => {
    await register({ ...ada, role: "organizer" });
    await register(grace);
    for (const [account, role, status] of [[ada, "organizer", 200], [grace, "customer", 403]] as const) {
      const login = await post("/api/v1/auth/login", { email: account.email, password: account.password });
      expect(login.json().user.role).toBe(role);
      const response = await app.inject({
        method: "GET",
        url: "/organizer-only",
        headers: { authorization: `Bearer ${login.json().accessToken}` },
      });
      expect(response.statusCode).toBe(status);
    }
  });
});

describe("refresh tokens", () => {
  it("rotates once and rejects the old token", async () => {
    const { refreshToken } = await register(ada);
    const rotated = await post("/api/v1/auth/refresh", { refreshToken });
    expect(rotated.statusCode).toBe(200);
    expect((await post("/api/v1/auth/refresh", { refreshToken })).statusCode).toBe(401);
    expect((await post("/api/v1/auth/refresh", { refreshToken: rotated.json().refreshToken })).statusCode).toBe(200);
  });

  it("lets only one of several concurrent refreshes succeed", async () => {
    const { refreshToken } = await register(ada);
    const responses = await Promise.all(Array.from({ length: 5 }, () => post("/api/v1/auth/refresh", { refreshToken })));
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 401, 401, 401, 401]);
    expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(1);
  });

  it("rejects a token that was logged out or has expired in the database", async () => {
    const first = await register(ada);
    expect((await post("/api/v1/auth/logout", { refreshToken: first.refreshToken })).statusCode).toBe(204);
    expect((await post("/api/v1/auth/refresh", { refreshToken: first.refreshToken })).statusCode).toBe(401);

    const second = await register(grace);
    await prisma.refreshToken.updateMany({ where: { userId: second.user.id }, data: { expiresAt: new Date(0) } });
    expect((await post("/api/v1/auth/refresh", { refreshToken: second.refreshToken })).statusCode).toBe(401);
  });
});

describe("/api/v1/users/me", () => {
  it("returns and updates the profile", async () => {
    const { accessToken } = await register(ada);
    const profile = await me("GET", accessToken);
    expect(profile.statusCode).toBe(200);
    expect(profile.json().user).toMatchObject({ username: "ada_lovelace", role: "customer" });
    expect(profile.json().user).not.toHaveProperty("passwordHash");

    const updated = await me("PATCH", accessToken, { username: "Countess", email: "Countess@example.com" });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().user).toMatchObject({ username: "countess", email: "countess@example.com" });
  });

  it("rejects an update to a taken username", async () => {
    await register(ada);
    const { accessToken } = await register(grace);
    expect((await me("PATCH", accessToken, { username: ada.username })).statusCode).toBe(409);
  });

  it("deletes the account and its tokens, then returns 404 for the still-valid access token", async () => {
    const { accessToken, refreshToken } = await register(ada);
    expect((await me("DELETE", accessToken)).statusCode).toBe(204);
    expect(await prisma.refreshToken.count()).toBe(0);
    expect((await me("GET", accessToken)).statusCode).toBe(404);
    expect((await me("PATCH", accessToken, { username: "ghost" })).statusCode).toBe(404);
    expect((await me("DELETE", accessToken)).statusCode).toBe(404);
    expect((await post("/api/v1/auth/refresh", { refreshToken })).statusCode).toBe(401);
  });

  it("refuses to delete an organizer who owns venues", async () => {
    const { user, accessToken } = await register({ ...ada, role: "organizer" });
    await prisma.venue.create({ data: { organizerId: user.id, name: "Hall", city: "Kathmandu" } });
    const response = await me("DELETE", accessToken);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("ACCOUNT_IN_USE");
  });

  it("rejects expired access tokens and refresh tokens used as access tokens", async () => {
    const { user, refreshToken } = await register(ada);
    const expired = jwt.sign({ sub: user.id, role: "customer", type: "access" }, process.env.JWT_SECRET!, {
      expiresIn: -1,
      jwtid: randomUUID(),
    });
    expect((await me("GET", expired)).statusCode).toBe(401);
    expect((await me("GET", refreshToken)).statusCode).toBe(401);
  });
});
