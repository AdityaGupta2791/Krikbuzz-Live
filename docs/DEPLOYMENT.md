# Module 0 deployment setup

The service is designed for one Render web service and one Supabase Postgres
project. The Render Blueprint is at the repository root in `render.yaml`.

## Local development

1. Use Node.js 22.12 or newer and npm 10.8 or newer.
2. Create a Supabase project in Singapore, or use a local PostgreSQL database.
3. Copy `.env.example` to `.env` and set `DATABASE_URL` to the PostgreSQL URL.
   For Supabase, use the **Session pooler** connection string from the project's
   database settings. Set `JWT_SECRET` to a random secret of at least 32
   characters and set the admin email and password. Keep these values private.
4. Run `npm ci`, then `npm run dev`.

The backend runs on port 3000 and Vite runs on port 5173. Vite proxies `/api`
and `/ws` to the backend. The server applies migrations before it starts
accepting requests.

## Render and Supabase

1. Create the Supabase project in the Singapore region and copy its Session
   pooler URI. The production server enables TLS for its PostgreSQL connection.
2. Push this repository to a Git provider and create a Render Blueprint from
   its root `render.yaml`.
3. Set `DATABASE_URL` in Render to the Supabase Session pooler URI. Set
   `JWT_SECRET`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in Render as private
   environment values. Render's free web service provides `PORT`; the server
   listens on `0.0.0.0`.
4. Deploy. Render uses `npm ci --include=dev`, builds both workspaces, starts
   the server with `npm start`, and checks `/api/health`.
5. Verify the public `/api/health` response is `{"status":"ok"}` and the root
   URL serves the React shell.

On the first start, the migration runner creates the protected
`schema_migrations` table and applies ordered `.sql` files in `server/migrations`.
Later modules add application tables through that runner. It holds a PostgreSQL
advisory lock so two starting processes do not apply the same migration at once.
The server seeds or updates the admin account from `ADMIN_EMAIL` and
`ADMIN_PASSWORD` at startup. Signup requests always create fans.

## Uptime ping

The repository includes a GitHub Actions workflow that calls the health endpoint
every five minutes. In the repository's **Settings → Secrets and variables →
Actions → Variables**, add `HEALTH_URL` with the complete public URL ending in
`/api/health`. The workflow can also be run manually. GitHub may delay scheduled
workflows, so this is an uptime nudge rather than a strict availability monitor.
