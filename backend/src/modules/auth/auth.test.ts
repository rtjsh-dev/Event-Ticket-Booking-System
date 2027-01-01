import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.JWT_SECRET = "auth-test-secret-that-is-at-least-32-characters-long";

const db = vi.hoisted(() => ({
  user: { create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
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

const { default: apiV1 } = await import("../../api-v1.js");
const { errorHandler } = await import("../../shared/errors/error-handler.js");
const { default: Fastify } = await import("fastify");
const { authenticate, requireRole } = await import("./authenticate.js");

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
  app.setErrorHandler(errorHandler);
  app.register(apiV1, { prefix: "/api/v1" });
  app.get("/organizer-only", { preHandler: [authenticate, requireRole("organizer")] }, async () => ({ ok: true }));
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
      url: "/api/v1/auth/register",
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
      data: expect.objectContaining({ username: "ada_lovelace", email: "ada@example.com", role: "customer" }),
    });
    expect(db.refreshToken.create).toHaveBeenCalledOnce();
    await app.close();
  });

  it("rejects malformed registration and maps duplicate accounts to 409", async () => {
    const app = await makeApp();
    const invalid = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { username: "x" } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("VALIDATION_ERROR");
    expect(db.user.create).not.toHaveBeenCalled();

    db.user.create.mockRejectedValue(Object.assign(new Error("unique constraint"), { code: "P2002" }));
    const duplicate = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { username: "ada_lovelace", email: "ada@example.com", password: "correct horse battery" },
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe("ACCOUNT_EXISTS");
    await app.close();
  });

  it("logs in by username or email and rejects bad credentials", async () => {
    db.user.findFirst.mockResolvedValue({ ...user, passwordHash: await (await import("bcryptjs")).default.hash("correct horse battery", 4) });
    db.refreshToken.create.mockResolvedValue({});
    const app = await makeApp();

    const success = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username: "ADA_LOVELACE", password: "correct horse battery" } });
    expect(success.statusCode).toBe(200);
    expect(success.json().user.role).toBe("customer");
    expect(db.user.findFirst).toHaveBeenCalledWith({ where: { OR: [{ email: "ada_lovelace" }, { username: "ada_lovelace" }] } });

    const failure = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: "ada@example.com", password: "wrong-password" } });
    expect(failure.statusCode).toBe(401);
    expect(failure.json().error.code).toBe("UNAUTHORIZED");
    await app.close();
  });

  it("rotates a valid refresh token once and rejects reuse", async () => {
    db.user.findFirst.mockResolvedValue({ ...user, passwordHash: await (await import("bcryptjs")).default.hash("correct horse battery", 4) });
    db.refreshToken.create.mockResolvedValue({});
    db.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    const app = await makeApp();
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: user.email, password: "correct horse battery" } });
    const oldToken = login.json().refreshToken;
    const stored = { id: "refresh-id", userId: user.id, user, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) };
    db.refreshToken.findUnique.mockResolvedValue(stored);

    const rotated = await app.inject({ method: "POST", url: "/api/v1/auth/refresh", payload: { refreshToken: oldToken } });
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json().refreshToken).not.toBe(oldToken);
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "refresh-id" }) }));

    db.refreshToken.findUnique.mockResolvedValue({ ...stored, revokedAt: new Date() });
    const reused = await app.inject({ method: "POST", url: "/api/v1/auth/refresh", payload: { refreshToken: oldToken } });
    expect(reused.statusCode).toBe(401);
    await app.close();
  });

  it("revokes refresh tokens on logout and requires a valid access token for /users/me", async () => {
    db.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    const app = await makeApp();
    const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", payload: { refreshToken: "opaque-token" } });
    expect(logout.statusCode).toBe(204);
    expect(db.refreshToken.updateMany).toHaveBeenCalledOnce();

    const unauthorized = await app.inject({ method: "GET", url: "/api/v1/users/me" });
    expect(unauthorized.statusCode).toBe(401);
    await app.close();
  });

  it("registers organizers and rejects unknown roles", async () => {
    db.user.create.mockResolvedValue({ ...user, role: "organizer" });
    db.refreshToken.create.mockResolvedValue({});
    const app = await makeApp();
    const payload = { username: "ada_lovelace", email: user.email, password: "correct horse battery" };

    const organizer = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { ...payload, role: "organizer" } });
    expect(organizer.statusCode).toBe(201);
    expect(organizer.json().user.role).toBe("organizer");
    expect(db.user.create).toHaveBeenCalledWith({ data: expect.objectContaining({ role: "organizer" }) });

    db.user.create.mockClear();
    const unknown = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { ...payload, role: "admin" } });
    expect(unknown.statusCode).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
    await app.close();
  });

  it.each([["organizer", 200], ["customer", 403]])("role guard responds to a logged-in %s with %i", async (role, status) => {
    const passwordHash = await (await import("bcryptjs")).default.hash("correct horse battery", 4);
    db.user.findFirst.mockResolvedValue({ ...user, role, passwordHash });
    db.refreshToken.create.mockResolvedValue({});
    const app = await makeApp();
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: user.email, password: "correct horse battery" } });
    expect(login.json().user.role).toBe(role);

    const response = await app.inject({
      method: "GET", url: "/organizer-only",
      headers: { authorization: `Bearer ${login.json().accessToken}` },
    });
    expect(response.statusCode).toBe(status);
    const anonymous = await app.inject({ method: "GET", url: "/organizer-only" });
    expect(anonymous.statusCode).toBe(401);
    await app.close();
  });

  it.each([
    ["P2025", 404, "NOT_FOUND"],
    ["P2002", 409, "ACCOUNT_EXISTS"],
  ])("maps %s to %i when updating /users/me", async (code, status, error) => {
    db.user.create.mockResolvedValue(user);
    db.refreshToken.create.mockResolvedValue({});
    const app = await makeApp();
    const registered = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { username: user.username, email: user.email, password: "correct horse battery" },
    });
    db.user.update.mockRejectedValue(Object.assign(new Error("prisma error"), { code }));

    const response = await app.inject({
      method: "PATCH", url: "/api/v1/users/me",
      headers: { authorization: `Bearer ${registered.json().accessToken}` },
      payload: { username: "new_name" },
    });
    expect(response.statusCode).toBe(status);
    expect(response.json().error.code).toBe(error);
    await app.close();
  });

  it.each([["/api/v1/auth/register", 5], ["/api/v1/auth/login", 5]])("rate limits %s after %i requests per IP", async (url, max) => {
    const app = await makeApp();
    for (let i = 0; i < max; i++) {
      expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(400);
    }

    const limited = await app.inject({ method: "POST", url, payload: {} });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe("RATE_LIMITED");
    expect(limited.headers["retry-after"]).toBeDefined();

    const otherIp = await app.inject({ method: "POST", url, payload: {}, remoteAddress: "10.0.0.2" });
    expect(otherIp.statusCode).toBe(400);
    const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", payload: {} });
    expect(logout.statusCode).toBe(400);
    await app.close();
  });
});
