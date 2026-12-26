# Krikbuzz Live

A mobile-first, real-time cricket match centre for a looping demo T20. Fans can follow the live score, inspect the scorecard, predict over runs, chat, and ask questions grounded in stored match deliveries.

**Live app:** [krikbuzz-live-cr81.onrender.com](https://krikbuzz-live-cr81.onrender.com)

## Features

- Live scoreboard and ball feed over WebSocket, with REST replay after reconnects.
- Two-innings scorecard, next-over predictions, cumulative leaderboard, and moderated chat.
- Ask the match: a local matcher handles common questions, and Gemini classifies less familiar phrasing. Server code calculates and formats every statistic.
- Ask by voice in supported browsers, with the spoken transcript sent as a match question and answers available for read-aloud.
- JWT authentication with fan and admin roles. The admin account is seeded from environment variables.

## Requirements

- Node.js 22.12 or newer and npm 10.8 or newer.
- PostgreSQL. Supabase is used by the hosted service.

## Local setup

1. Install packages:

   ```sh
   npm ci
   ```

2. Copy `.env.example` to `.env` and set `DATABASE_URL`, a `JWT_SECRET` of at least 32 characters, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. `GEMINI_API_KEY` is optional for local development. Set `TEST_DATABASE_URL` to a separate test database if you want to run the Postgres integration tests.

   PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

   macOS or Linux:

   ```sh
   cp .env.example .env
   ```

3. Start the client and server:

   ```sh
   npm run dev
   ```

   Open `http://localhost:5173`. The server applies pending migrations and seeds the admin account at startup.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite client and API server |
| `npm run lint` | Run ESLint across the repository |
| `npm test` | Run server and client tests; Postgres integration tests run when a separate `TEST_DATABASE_URL` is configured |
| `npm run build` | Type-check and create production client and server builds |
| `npm start` | Start the production server (serves `client/dist`) |
| `npm run loadtest -- <url>` | Connect 50 WebSocket clients for 60 seconds and report sequence gaps and delivery spread |

## Architecture

```mermaid
flowchart LR
  Browser[React client] <-->|REST| Routes[Express routes]
  Browser <-->|WebSocket| Hub[WebSocket hub]
  Routes --> Controllers[Controllers]
  Controllers --> Services[Services]
  Services --> Repos[Repositories]
  Repos --> DB[(Supabase Postgres)]
  Simulator[Match simulator] --> Ball[Ball service]
  Ball --> Repos
  Ball --> Bus[Event bus]
  Bus --> Hub
  Chat[Chat service] --> Bus
  Commentary[Commentary worker] --> Gemini[Gemini]
  Commentary --> Repos
  Ask[Ask service] --> Gemini
  Ask --> Repos
  Ask --> Cricket[Pure cricket stats]
  Cricket --> Ask
```

The server is organized as routes → controllers → services → repositories. SQL stays in repositories. Cricket rules and match statistics are pure functions under `server/src/cricket/`. A ball is committed before the event bus publishes it; the ball pipeline does not wait for AI.

## Project assumptions

These decisions fill gaps in the original brief (PRD section 7):

1. Overs are numbered 1–20.
2. An adjacent prediction bucket is one position to either side; `0-5` and `11+` are not adjacent.
3. Read endpoints and WebSocket connections are public. Write endpoints require a token.
4. The API accepts predictions for any over that has not started; the UI offers only the next over.
5. The leaderboard is cumulative across demo loops.
6. Ball history is retained for two hours.
7. Teams and players are fictional.
8. Admin `simulate` advances one ball by default; an optional `{ "balls": n }` advances 1–6 balls.
9. When the moderation model is unavailable, the local word filter is used.
10. The scripted match repeats, so returning fans could remember its outcomes.

## Walkthrough notes

**How does a reconnecting fan receive missed balls?** The client reconnects with its last `seq`. The server buffers live events, replays stored balls after that sequence in order, then flushes the buffer while discarding duplicates. The client also detects gaps and requests missing balls over REST.

**How is Ask prevented from inventing statistics?** Gemini returns only a validated intent and optional query details. The service loads this match cycle’s stored balls, pure cricket functions compute the figures, and a server template forms the answer. Unsupported questions are refused.

**What fails first around 100,000 fans?** The single Node process becomes the first limit: CPU and memory spent broadcasting each event. Reconnect traffic then increases database load, while moderation and Ask use up AI quota. The planned scale-out path uses multiple socket servers with Redis pub/sub, a single simulator process, cached recent-ball replay, and higher-capacity AI service.

## Deployment

The hosted app uses one Render web service in Singapore and a Supabase Postgres session-pooler URL. Render builds with `npm ci --include=dev && npm run build`, starts with `npm start`, and checks `/api/health`. Set secrets in the hosting provider’s environment settings; do not put `.env` in Git.

For the full contract and implementation details, see [docs/PRD.md](docs/PRD.md), [docs/TECH_DESIGN.md](docs/TECH_DESIGN.md), and [docs/MODULES.md](docs/MODULES.md).

## Submission test logins

Both accounts were checked against the live app with `POST /api/auth/login` and returned HTTP 200.

- Admin: `admin@example.com` / `admin@pass` (role: `admin`)
- Fan: `you@email.com` / `you@pass` (role: `fan`)

The fan account already existed, so signup was not needed.

## Feature status

| Feature | Status | Notes |
| --- | --- | --- |
| M1 — Authentication and roles | Implemented | Signup/login, seeded admin, and server-side role checks. Auth contract tests pass; both live test logins returned HTTP 200 with the expected roles. |
| M2 — Match engine and simulator | Implemented | Cricket rules, persisted ball sequence, looping simulator, match detail, scorecard, and admin simulation are present. Cricket and match tests cover rules, sequence continuity, loop wrap, and authorization. |
| M3 — Realtime delivery | Implemented | WebSocket hub, replay by `seq`, gap recovery, heartbeat, and backpressure are present. Realtime tests cover replay and continuity; a 50-client live load test was not rerun for this README update. |
| M4 — Predictions and leaderboard | Implemented | Prediction locking/scoring and leaderboard updates are present. Tests cover duplicate/started-over conflicts, scoring, and cycle behavior. |
| M5 — Fan chat and moderation | Implemented | Authenticated chat, rate limits, Gemini moderation, and local English/Hinglish fallback are present. Tests cover blocked variants, allowed cricket banter, persistence/broadcast behavior, and rate limits. |
| M6 — AI commentary and Ask | Implemented | Commentary is validated and cached; Ask uses match data and server-computed statistics with refusals for unsupported questions. AI and Ask tests cover fallback, grounding, overs, and delivery counts. |
| M7 — Product quality and accessibility | Implemented | Loading/error states, keyboard-operable tabs, labels, visible focus, skip link, and score announcements are present. Tests cover score announcements; the repository has no full automated accessibility audit. |
| G1 — Redis scaling | Skipped | The app uses an in-memory event bus; Redis scaling and multi-instance shared events are not implemented. |
| G2 — AI innings summaries | Implemented | Summaries are persisted and published with exactly three validated highlights and a computed fallback. Tests cover facts, validation, persistence, and live summary updates. |
| Bonus — Voice Ask | Implemented | Speech input, transcript submission, and optional read-aloud are present. Tests cover standard/prefixed browser support, unsupported browsers, and transcript handling. |
| Bonus — Push notifications | Not built | No push-notification implementation is present. |
| Bonus — Offline PWA | Not built | No service worker or offline PWA behavior is present. |

## AI usage log

- **Claude:** planning, drafting the PRD, technical design, module plan and `AGENTS.md`, plus a pre-submission review.
- **Antigravity IDE:** coding with Gemini Helium and GPT-6 Luna.
- **Inside the app:** Gemini 3.5 Flash-Lite, with Gemini 3.1 Flash-Lite as fallback, supports commentary, chat moderation, Ask intent classification, and innings summaries.
