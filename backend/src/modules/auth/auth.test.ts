import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.JWT_SECRET = "auth-test-secret-that-is-at-least-32-characters-long";

const db = vi.hoisted(() => ({
  user: { create: vi.fn(), findFirst: vi.fn() },
  refreshToken: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  transaction: vi.fn(),
}));

vi.mock("../../shared/db/prisma.js", () => ({
  prisma: {
    user: db.user,
    refreshToken: db.refreshToken,
    $transaction: db.transaction,
  },
}));

const { default: Fastify } = await import("fastify");
const { default: authRoutes } = await import("./auth.routes.js");
const { default: userRoutes } = await import("../users/user.routes.js");

const user = {
  id: "d6afcb6a-e46c-47e6-b098-17ebbc7065db",
  username: "ada_lovelace",
  email: "ada@example.com",
  passwordHash: "",
  role: "customer",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

async function makeApp() {
  const app = Fastify();
  app.decorateRequest("authUser", null);
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(userRoutes, { prefix: "/users" });
  return app;
}

describe("auth endpoints", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.transaction.mockImplementation(async (run) => run({
      refreshToken: {
        findUnique: db.refreshToken.findUnique,
        updateMany: db.refreshToken.updateMany,
        create: db.refreshToken.create,
      },
    }));
  });

  it("validates registration and creates an account with a token pair", async () => {
    db.user.create.mockResolvedValue(user);
    db.refreshToken.create.mockResolvedValue({});
    const app = await makeApp();

    const response = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { username: "Ada_Lovelace", email: "ADA@example.com", password: "correct horse battery" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      user: { id: user.id, username: user.username },
      tokenType: "Bearer",
      expiresIn: 900,
    });
    expect(response.json().accessToken).toEqual(expect.any(String));
    expect(response.json().refreshToken).toEqual(expect.any(String));
    expect(db.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ username: "ada_lovelace", email: "ada@example.com" }),
    });
    expect(db.refreshToken.create).toHaveBeenCalledOnce();
    await app.close();
  });

  it("rejects malformed registration and maps duplicate accounts to 409", async () => {
    const app = await makeApp();
    const invalid = await app.inject({ method: "POST", url: "/auth/register", payload: { username: "x" } });
    expect(invalid.statusCode).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();

    db.user.create.mockRejectedValue(Object.assign(new Error("unique constraint"), { code: "P2002" }));
    const duplicate = await app.inject({
      method: "POST", url: "/auth/register",
      payload: { username: "ada_lovelace", email: "ada@example.com", password: "correct horse battery" },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error).toBe("ACCOUNT_EXISTS");
    await app.close();
  });

  it("logs in by username or email and rejects bad credentials", async () => {
    db.user.findFirst.mockResolvedValue({ ...user, passwordHash: await (await import("bcryptjs")).default.hash("correct horse battery", 4) });
    db.refreshToken.create.mockResolvedValue({});
    const app = await makeApp();

    const success = await app.inject({ method: "POST", url: "/auth/login", payload: { username: "ADA_LOVELACE", password: "correct horse battery" } });
    expect(success.statusCode).toBe(200);
    expect(db.user.findFirst).toHaveBeenCalledWith({ where: { OR: [{ email: "ada_lovelace" }, { username: "ada_lovelace" }] } });

    const failure = await app.inject({ method: "POST", url: "/auth/login", payload: { identifier: "ada@example.com", password: "wrong-password" } });
    expect(failure.statusCode).toBe(401);
    expect(failure.json().error).toBe("INVALID_CREDENTIALS");
    await app.close();
  });

  it("rotates a valid refresh token once and rejects reuse", async () => {
    db.user.findFirst.mockResolvedValue({ ...user, passwordHash: await (await import("bcryptjs")).default.hash("correct horse battery", 4) });
    db.refreshToken.create.mockResolvedValue({});
    db.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    const app = await makeApp();
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { email: user.email, password: "correct horse battery" } });
    const oldToken = login.json().refreshToken;
    const stored = { id: "refresh-id", userId: user.id, user, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) };
    db.refreshToken.findUnique.mockResolvedValue(stored);

    const rotated = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken: oldToken } });
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json().refreshToken).not.toBe(oldToken);
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "refresh-id" }) }));

    db.refreshToken.findUnique.mockResolvedValue({ ...stored, revokedAt: new Date() });
    const reused = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken: oldToken } });
    expect(reused.statusCode).toBe(401);
    await app.close();
  });

  it("revokes refresh tokens on logout and requires a valid access token for /users/me", async () => {
    db.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    const app = await makeApp();
    const logout = await app.inject({ method: "POST", url: "/auth/logout", payload: { refreshToken: "opaque-token" } });
    expect(logout.statusCode).toBe(204);
    expect(db.refreshToken.updateMany).toHaveBeenCalledOnce();

    const unauthorized = await app.inject({ method: "GET", url: "/users/me" });
    expect(unauthorized.statusCode).toBe(401);
    await app.close();
  });
});
