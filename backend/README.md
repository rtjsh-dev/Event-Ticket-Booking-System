# Backend setup

Requires Node.js, pnpm, and Docker Desktop.

```sh
cp .env.example .env
# Set JWT_SECRET to a private random value of at least 32 characters.
pnpm install
pnpm db:up
pnpm db:generate
pnpm db:migrate
pnpm dev
```

PostgreSQL runs on `localhost:5432` and stores its data in the `postgres_data` Docker volume. `pnpm db:down` stops the service; `docker compose down -v` also deletes its data.

## Authentication and user endpoints

- `POST /auth/register` — `{ "username", "email", "password", "role"? }`; `role` is `customer` (default) or `organizer`. Returns user (including `role`), access token, and refresh token.
- `POST /auth/login` — `{ "identifier", "password" }` (or `email` or `username` in place of `identifier`); returns user (including `role`), access token, and refresh token.
- `POST /auth/refresh` — `{ "refreshToken" }`; rotates the refresh token and returns a new token pair.
- `POST /auth/logout` — `{ "refreshToken" }`; revokes that refresh token.
- `GET /users/me` — returns the authenticated user's profile.
- `PATCH /users/me` — updates `username` and/or `email`.
- `DELETE /users/me` — deletes the authenticated user's account.

Use `Authorization: Bearer <accessToken>` for `/users/me`. Passwords are hashed with bcrypt; refresh tokens are stored as SHA-256 hashes. Access tokens expire after 15 minutes and refresh tokens after 30 days.

Restrict a route by role with `{ preHandler: [authenticate, requireRole("organizer")] }`; other roles receive `403 FORBIDDEN`.

Per IP address, `/auth/register` allows 5 requests per minute and `/auth/login` allows 10. Beyond that they return `429 RATE_LIMITED` with a `Retry-After` header. Counts are held in memory, per server process.

## Tests

```sh
pnpm test               # unit tests, no database needed
pnpm db:test:up         # start the test database on localhost:5433
pnpm test:integration   # apply migrations and test against that database
```

Integration tests delete all rows between tests. To use another database, set `TEST_DATABASE_URL`; its name must end in `_test`.
