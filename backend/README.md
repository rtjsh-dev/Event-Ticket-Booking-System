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

## API

All paths below use the prefix `/api/v1`, including `/api/v1/auth/login` and `/api/v1/users/me`. The old unversioned auth and user paths have been removed. Errors use the format `{ "error": { "code": "UNAUTHORIZED", "message": "Bearer access token required" } }`.

## Authentication and user endpoints

- `POST /auth/register` — `{ "username", "email", "password", "role"? }`; `role` is `customer` (default) or `organizer`. Returns user (including `role`), access token, and refresh token.
- `POST /auth/login` — `{ "identifier", "password" }` (or `email` or `username` in place of `identifier`); returns user (including `role`), access token, and refresh token.
- `POST /auth/refresh` — `{ "refreshToken" }`; rotates the refresh token and returns a new token pair.
- `POST /auth/logout` — `{ "refreshToken" }`; revokes that refresh token.
- `GET /users/me` — returns the authenticated user's profile.
- `PATCH /users/me` — updates `username` and/or `email`.
- `DELETE /users/me` — deletes the authenticated user's account.

Use `Authorization: Bearer <accessToken>` for `/users/me`. New passwords use Argon2id. Successful login upgrades existing bcrypt hashes automatically. Refresh tokens are stored as SHA-256 hashes. Access tokens expire after 15 minutes and refresh tokens after 30 days.

Restrict a route by role with `{ preHandler: [authenticate, requireRole("organizer")] }`; other roles receive `403 FORBIDDEN`.

Per IP address, `/auth/register` allows 5 requests per minute and `/auth/login` allows 5. Beyond that they return `429 RATE_LIMITED` with a `Retry-After` header. Counts are held in memory, per server process.

## Venue and event endpoints

- `POST /venues` (organizer): `{ "name", "city" }`.
- `POST /venues/:id/seats` (organizer): `{ "rows": [{ "section", "rowLabel", "category", "firstSeat"?, "seatCount" }] }`; numbers seats from `firstSeat` (default 1). Up to 5000 seats per request, all or nothing.
- `POST /events` (organizer): `{ "venueId", "title", "startsAt", "queueEnabled"? }`; creates a draft. `startsAt` is ISO 8601 with a time zone.
- `POST /events/:id/publish` (organizer): `{ "prices": { "VIP": 5000, "regular": 2000 } }`; prices are in cents, one per seat category in the venue. Copies the venue's seats into the event. Seats added to the venue later are not included.
- `POST /events/:id/cancel` lets the owning organizer cancel a published event before it starts. Cancelled events disappear from listings. Their detail pages show `cancelled` and seat map requests return 409.
- `GET /events?limit=20&cursor=...`: upcoming published events by start time. Pass `nextCursor` as `cursor` to get the next page.
- `GET /events/:id`: event detail. Drafts return 404.
- `GET /events/:id/seats`: seat map with price and status.

## Tests

```sh
pnpm test               # unit tests, no database needed
pnpm db:test:up         # start the test database on localhost:5433
pnpm test:integration   # apply migrations and test against that database
```

Integration tests delete all rows between tests. To use another database, set `TEST_DATABASE_URL`; its name must end in `_test`.
