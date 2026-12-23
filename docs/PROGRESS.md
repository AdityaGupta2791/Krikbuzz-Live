# Build progress

## Module 0: Skeleton and first deploy

**Status:** Local implementation verified; live deployment checks remain open.

### Implemented

- Added root npm workspaces for the Express server and React client, strict
  TypeScript settings, ESLint, Vitest and the requested root scripts.
- Added the Express health contract, startup environment validation, PostgreSQL
  pool and startup migration runner with advisory locking and RLS enabled on
  `schema_migrations`.
- Added the React/Tailwind shell, Vite API and WebSocket proxies, Render
  Blueprint, deployment instructions and a five-minute GitHub Actions pinger.
- Added an initial health smoke check under `npm run loadtest`; the 50-client
  WebSocket load test belongs to Module 3.
- Dependency choices follow the documented stack. `concurrently` starts both
  workspace dev servers, `tsx` runs TypeScript directly in development, and
  Supertest/Vitest/ESLint/TypeScript provide the requested test and quality
  scripts.

### Verification

- `npm ci --include=dev` passed from the lockfile (351 packages; 0 reported
  vulnerabilities).
- `npm run lint` passed.
- `npm test` passed (1 file, 2 tests: the health contract and frontend root
  shell route).
- `npm run build` passed for the client and server.
- Live Render health and root URL checks, plus a migration run against Supabase,
  still need deployment credentials and a public service URL.

### Open items

- `docs/Krikbuzz Live.pdf` could not be extracted in this environment because no
  PDF reader is installed. The PRD and technical design were read and used.
- No Git repository metadata or deployment credentials were present in the
  workspace. Render and the GitHub Actions pinger therefore have not been
  provisioned or exercised against a live service.

## Module 1: Auth and roles

**Status:** Local contract tests, lint and builds pass. PostgreSQL-backed
verification remains open because no `TEST_DATABASE_URL` or live database URL
is configured.

### Implemented

- Added the `users` migration with the documented columns, fan/admin role check,
  unique email and RLS enabled without policies.
- Added parameterized user repository queries, bcryptjs password hashing,
  seven-day HS256 tokens, signup/login controllers and routes, Bearer auth and
  role middleware, and a central API error handler.
- Added startup admin seeding from the required `ADMIN_EMAIL` and
  `ADMIN_PASSWORD` settings. Signup always writes the `fan` role, regardless of
  extra request fields.
- Added login/signup screens, client session storage and logout. Added the
  JWT/admin settings to `.env.example`, Render and the deployment instructions.
- Added `bcryptjs` and `jsonwebtoken` as specified by the technical design, plus
  the JWT TypeScript definitions.

### Verification

- `npm run lint` passed.
- `npm test` passed (2 files, 8 tests), covering signup, login, duplicate email,
  invalid input, password hash omission, ignored signup role, admin seeding and
  authorization responses.
- `npm run build` passed for the client and server.

### Open items

- Contract tests use an in-memory repository. The SQL migration, repository
  queries and startup admin seed have not been exercised against PostgreSQL.
- Live auth and admin-seed behavior need Render/Supabase environment values and
  a deployed service to verify.
