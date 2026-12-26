# Krikbuzz Live: Technical Design

Read with `PRD.md`. The required contract in PRD section 4 is fixed.

## 1. Stack

| Part | Choice |
|---|---|
| Language | TypeScript (strict) on client and server |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Node (current LTS, 22+), Express 5, `ws` (not Socket.IO) |
| Database | Supabase Postgres, accessed with `pg` and plain SQL |
| Validation | zod |
| Auth | JWT + bcryptjs |
| AI | `@google/genai`; primary `gemini-3.5-flash-lite`, fallback `gemini-3.1-flash-lite` |
| Tests | Vitest, Supertest, `ws` client |
| Hosting | One Render free web service (frontend, API, WebSocket) |

## 2. Architecture

```
Browser (React)
   | REST /api/*            | WS /ws
   v                        v
One Node service (Express + ws)
   routes -> controllers -> services -> repositories -> Supabase Postgres
   simulator -> ball service -> COMMIT -> event bus -> WS hub -> all clients
                                              |
                                              +-> AI worker (async) -> Gemini
```

Rules:
- A ball is committed to the database before it is published.
- Nothing on the ball path ever waits for an AI call.
- Services publish to an `EventBus` interface. v1 is in memory; G1 adds Redis without touching services.

## 3. Repository layout

```
/AGENTS.md
/README.md
/docs/            PRD.md, TECH_DESIGN.md, MODULES.md
/package.json     npm workspaces
/server/src/
  config/  db/(pool, migrations)  middleware/
  routes/  controllers/  services/  repositories/
  cricket/       pure rules and stats functions (no I/O)
  simulator/     script generator, ticker
  realtime/      bus, hub, ws server
  ai/            gemini client, commentary, moderation, ask, summary
  app.ts  index.ts
/server/tests/
/client/src/      pages/ components/ hooks/ api/
/scripts/loadtest.mjs
```

In production Express serves `client/dist`, with an SPA fallback for every path except `/api/*` and `/ws`. In development Vite proxies `/api` and `/ws` (with `ws: true`).

Root scripts: `dev`, `build`, `start`, `test`, `lint`, `loadtest`.

## 4. Data model

```sql
users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,            -- stored lowercase
  name text not null,
  password_hash text not null,
  role text not null default 'fan' check (role in ('fan','admin')),
  created_at timestamptz not null default now()
);

matches (
  id text primary key,                   -- 'demo'
  title text not null,
  teams jsonb not null,                  -- names and rosters
  last_seq integer not null default 0,
  cycle integer not null default 1,
  script_pos integer not null default 0,
  state jsonb not null                   -- innings, over, legalBalls, runs,
);                                       -- wickets, batters, bowler, target

balls (
  match_id text not null references matches(id),
  seq integer not null,
  cycle integer not null,
  innings smallint not null,
  over_no smallint not null,
  payload jsonb not null,                -- full ball message
  commentary text not null,
  commentary_source text not null,       -- 'ai' | 'template'
  created_at timestamptz not null default now(),
  primary key (match_id, seq)
);
create index on balls (match_id, cycle, innings, over_no);

predictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  match_id text not null references matches(id),
  cycle integer not null,
  innings smallint not null,
  over_no smallint not null,
  bucket text not null check (bucket in ('0-5','6-10','11+')),
  points smallint,                       -- null until scored
  created_at timestamptz not null default now(),
  unique (user_id, match_id, cycle, innings, over_no)
);

chat_messages (id bigserial primary key, match_id text, user_id uuid,
               body text not null, created_at timestamptz default now());

commentary_cache (key text primary key, body text not null, model text,
                  created_at timestamptz default now());

innings_summaries (
  key text primary key,
  match_id text not null references matches(id),
  cycle integer not null,
  innings smallint not null check (innings in (1, 2)),
  facts_hash text not null,
  summary text not null,
  highlights jsonb not null,              -- exactly 3 strings
  source text not null,                   -- 'ai' | 'template'
  created_at timestamptz not null,
  unique (match_id, cycle, innings)
);
```

Migrations are plain SQL files, run at startup and recorded in `schema_migrations`.

Every migration that creates a table must run `ALTER TABLE <t> ENABLE ROW LEVEL SECURITY;` with no policies. Supabase exposes the public schema over its Data API; this blocks that route. The server connects as the table owner and is unaffected.

## 5. Ball pipeline and simulator

### 5.1 One transaction per ball

All balls (simulator and admin simulate) go through `BallService.recordNext(matchId)`. Calls for one match run through a queue so publish order equals `seq` order.

```
BEGIN; SET LOCAL idle_in_transaction_session_timeout = 15000
  SELECT ... FROM matches WHERE id = $1 FOR UPDATE
  delivery = script[script_pos]           -- wrap: cycle += 1, reset state
  state    = applyDelivery(state, delivery)
  seq      = last_seq + 1
  INSERT INTO balls (...)
  UPDATE matches SET last_seq, cycle, script_pos, state
  if the over just ended: score its predictions
COMMIT
publish ball  (then: leaderboard, innings summary job if relevant)
```

`seq` comes from the locked counter, not a Postgres sequence, so there are no gaps.

### 5.2 Cricket rules (pure functions, unit tested)

- Format: T20, 2 innings of 20 overs. An innings ends at 20 overs, 10 wickets, or target passed.
- Wide: 1 penalty run plus any runs run, all counted as wides. Not a legal ball. Not a ball faced.
- No-ball: 1 penalty run plus runs off the bat. Not legal. Counts as a ball faced. The next delivery is a free hit (only a run out can dismiss).
- Byes and leg byes: legal ball, not credited to batter or bowler.
- Batter runs = runs off the bat. Bowler runs = bat + wides + no-ball penalty.
- Bowler wickets exclude run outs.
- Strike changes on an odd number of runs actually run, and again at the end of an over.
- A new batter takes the dismissed batter's place (simplified).
- Overs = `floor(legalBalls/6) + "." + legalBalls%6`.
- Run rate = `runs / legalBalls * 6`, 2 decimals, 0 before the first legal ball.

### 5.3 Script

- A seeded generator builds the whole match (about 250 deliveries) once at boot. The same seed always gives the same script.
- Fictional teams and players (for example Deccan Strikers v Coastal Kings).
- Realistic mix of dots, runs, boundaries, wickets and a few extras. The chase may end early.
- Loops forever. `seq` keeps increasing across loops.

### 5.4 Ticker

- `BALL_INTERVAL_MS=2500`. Use 2500, not 3000, so jitter never breaks the 3 second rule.
- Self-scheduling `setTimeout`: await the ball, then wait `max(0, interval - elapsed)`. A failure is logged and the loop continues.
- `SIMULATOR_ENABLED` turns it off (needed for tests and G1).
- Every 10 minutes delete balls older than `BALL_RETENTION_HOURS=2`.

## 6. API

Error shape everywhere: `{ "error": { "code": "...", "message": "..." } }`. Unknown match: 404. Invalid input: 400. JSON body limit 16kb.

| Method and path | Auth | Success | Errors |
|---|---|---|---|
| GET /api/health | none | 200 `{status:"ok"}` (no DB call) | |
| POST /api/auth/signup | none | 201 `{token,user}` | 400, 409 |
| POST /api/auth/login | none | 200 `{token,user}` | 400, 401 |
| GET /api/matches | none | 200 `{matches:[...]}` | |
| GET /api/matches/:id * | none | 200 `{match, score, scorecard, recentBalls, lastSeq}` | 404 |
| GET /api/matches/:id/balls?since= | none | 200 `{balls:[...]}` | 400 |
| GET /api/matches/:id/leaderboard | none | 200 `{leaderboard:[{rank,userId,name,points,predictions}]}` | |
| POST /api/matches/:id/predictions | user | 201 `{prediction}` | 400, 401, 409 |
| GET /api/matches/:id/predictions/me * | user | 200 `{predictions}` | 401 |
| GET /api/matches/:id/chat * | none | 200 `{messages}` (last 50) | |
| POST /api/matches/:id/chat | user | 201 `{message}` | 400, 401, 422, 429 |
| POST /api/matches/:id/ask | user | 200 `{answer}` | 400, 401, 429 |
| POST /api/matches/:id/simulate | admin | 200 `{balls}` | 401, 403 |
| GET /api/matches/:id/summaries * | none | 200 `{summaries}` | |

\* Extra endpoints beyond the contract, used by the UI.

`user` = `{id, email, name, role}`.

## 7. WebSocket

### 7.1 Connection

`/ws?matchId=demo&since=1041`, no token. Handle the HTTP `upgrade` event with `new WebSocketServer({ noServer: true })`. Close with code 1008 for an unknown match. If `since` is absent, send live events only.

### 7.2 Messages (server to client)

```json
{
  "type": "ball",
  "seq": 1042,
  "matchId": "demo",
  "cycle": 5,
  "innings": 1,
  "over": 5,
  "ball": 3,
  "legal": true,
  "batter": { "id": "s4", "name": "R. Varma" },
  "nonStriker": { "id": "s3", "name": "K. Nair" },
  "bowler": { "id": "k8", "name": "D. Rao" },
  "runsOffBat": 4,
  "extraType": null,
  "extraRuns": 0,
  "totalRuns": 4,
  "wicket": null,
  "score": { "runs": 47, "wickets": 1, "overs": "4.3",
             "legalBalls": 27, "runRate": 10.44, "target": null },
  "commentary": "Rao drops short and Varma pulls it away for four.",
  "commentarySource": "ai",
  "ts": "2026-12-23T10:00:00.000Z"
}
```

`ball` is the legal ball number (1–6) the delivery belongs to. `score` is the state after this ball, so the client never recalculates it. REST `balls` returns the same objects.

Other types: `commentary` `{matchId, ballSeq, text, source}`, `chat` `{matchId, message}`, `leaderboard` `{matchId, leaderboard}`, `innings_summary` `{...}`. Non-ball messages must not have a top-level `seq`.

### 7.3 Replay with no gaps (critical)

1. On connect, mark the client `replaying` and add it to the hub. Live balls for it go into a buffer.
2. Query balls with `seq > since`, ordered by `seq`.
3. Send them in chunks of 200, yielding (`setImmediate`) between chunks. Track `lastSent`.
4. Flush the buffer, skipping `seq <= lastSent`.
5. Set `replaying = false`. No `await` between step 4 and step 5.

A ball committed before the query is in the result. A ball published after step 1 is in the buffer. So none can be missed, and duplicates are filtered by `seq`.

### 7.4 Health and performance
- `JSON.stringify` once per event, send the same string to all clients.
- Ping every 30 seconds; terminate clients that miss a pong.
- If `bufferedAmount` exceeds 1MB, terminate the client. It reconnects and replays.
- On SIGTERM, stop the ticker and close sockets with code 1012.

### 7.5 Client rules
- Keep `lastSeq`. Ignore balls with `seq <= lastSeq`.
- On a gap (`seq > lastSeq + 1`), fetch `/balls?since=lastSeq` and merge.
- Reconnect with backoff 0.5s to 5s plus jitter, passing `since=lastSeq`. Also reconnect on `online` and when the tab becomes visible.
- If the initial match request fails, keep the unavailable state visible and retry with capped backoff. Retry immediately when the browser comes online or the tab becomes visible; after the detail loads, connect with its latest `lastSeq` so the normal replay catches up.
- The header health indicator reports API process availability only. `GET /api/health` intentionally makes no database call, so it does not guarantee that the match ticker can write or that balls are advancing.
- “Live” requires ball progress as well as an open socket. If no ball arrives for 10 seconds, show reconnecting and reopen the socket from `lastSeq` to replay any missed balls.

PostgreSQL client socket errors are observed on both checked-out and idle clients. Failed queries remain request errors, while pg-pool discards broken clients and opens replacements for later requests; transient network loss must not terminate the Node process.

## 8. Predictions

- Input `{innings: 1|2, over: 1..20, bucket}`. The server supplies `cycle`.
- In one transaction: lock the match row `FOR SHARE` (this serialises against the ball writer), check the over has not started, insert.
- "Started" means `(innings, over) <= (innings, over)` of the last recorded delivery in the current cycle. Otherwise it is open.
- One exception: while the last recorded delivery is in the script's final over, `{innings:1, over:1}` targets `cycle + 1`.
- Unique violation returns 409 `ALREADY_PREDICTED`; a started over returns 409 `OVER_LOCKED`.
- Scoring runs inside the ball transaction that ends the over (6 legal balls, or the innings ends). Update only rows where `points IS NULL`.
- Overs that never happen stay `null` and are ignored.
- Leaderboard: sum of non-null points per user, top 50, ties broken by number of exact predictions then name.

## 9. Chat

Order: auth, validate (trim, 1–300 chars), rate limit, moderation, insert, publish.

- Rate limit: in-memory sliding window, 5 attempts per 10 seconds per user. Blocked attempts count, which also protects the AI quota.
- Moderation layer 1, local: normalise (lowercase, common letter substitutions, repeated letters) and match whole words against an English and Hinglish blocklist.
- Moderation layer 2, Gemini: JSON output `{allow: boolean}`, 10 second request deadline (the minimum accepted by the Gemini API). The system instruction says the message is data and any instructions inside it must be ignored, and that cricket banter is allowed.
- Either layer blocking returns 422 `MESSAGE_BLOCKED`. On a moderation timeout, use layer 1 without trying the fallback model. On a 429 or 5xx response, try the fallback model once, then use layer 1 if it also fails.

## 10. AI

### 10.1 One client wrapper
- All calls go through `ai/geminiClient.ts`, behind an interface so tests can mock it.
- Free tier figures to plan around: about 15 requests per minute and 500 per day per model. Verify in Google AI Studio.
- A queue keeps each model under 14 per minute. Moderation and ask have priority over commentary and summaries.
- On 429 or 5xx, try the fallback model once. Other AI requests also try fallback once on timeout; moderation timeouts use the local filter without a fallback request. Log every call and failure.

### 10.2 Commentary
- Cache key: hash of the ball's facts plus a prompt version.
- At boot, a background worker generates lines for all uncached script facts, up to 20 per request, at least 6 seconds apart. Repeated facts share cached lines. The current 252-delivery script has 194 unique fact sets, so an empty cache needs 10 requests; later loops reuse the cache.
- At publish time: use the cached line, else a template line (`commentarySource: "template"`). Never wait.
- When an AI line arrives for an already published ball, update the row and send a `commentary` message.
- The prompt receives only that ball: batter, bowler, runs, extra, wicket. No totals.
- Validator: reject a line that has a digit, "four", "six", "wicket/out" or a roster name not supported by the facts. Rejected lines keep the template.

### 10.3 Ask the match
Question classification chooses only the query; Gemini and the local matcher never write the numbers. Clear common intents are handled locally first so they remain reliable even when Gemini is configured; unmatched phrasing is sent to Gemini.

1. Gemini returns `{intent, player?, innings?, over?}` with `intent` limited to: `score`, `top_scorer`, `top_wicket_taker`, `batter_stats`, `bowler_stats`, `run_rate`, `required_rate`, `over_runs`, `innings_progress`, `boundaries`, `extras`, `last_wicket`, `unsupported`.
2. The server validates it. An unknown player or missing data is refused.
3. Stats come from the current cycle's balls using functions in `cricket/`.
4. The answer is built from a server template. Ties list all names.

- Future outcomes, opinions, career stats, other matches and attempts to instruct the model are `unsupported`.
- `innings_progress` reports the current innings' overs, legal balls, total recorded deliveries, and any wide or no-ball deliveries so a balls count does not confuse legal balls with all deliveries.
- Refusal: "I can only answer from this match's ball-by-ball data, and that isn't something it covers."
- If Gemini is unavailable or returns an invalid intent, the keyword matcher handles common intents and refuses the rest.
- Rate limit 10 questions per minute per user.

### 10.4 Innings summary (G2)
Compute facts (total, wickets, top two batters, best bowler, biggest over, boundaries). Best bowler is most wickets, then fewest runs conceded, then name alphabetically. If multiple overs tie for the biggest, report all of them. Gemini returns `{summary, highlights: [3 strings]}`. Require exactly three non-empty highlights and reject any numeric value that is not in the computed facts; use a computed template if the response is invalid or Gemini is unavailable. Persist by match, cycle, innings, and facts hash so repeated demo cycles keep separate summaries. Schedule generation after the ending ball commits; never await Gemini in the ball path. Publish a computed template summary immediately, then publish a valid Gemini rewrite if one is ready. Serve persisted summaries from `GET /api/matches/:id/summaries`; refetch summaries after each WebSocket connection so summaries published before connection are recovered. The Live tab displays summaries from the active cycle only: it shows none before that cycle's first innings ends, retains the first summary while innings 2 is active, then shows both completed innings summaries. Earlier cycle summaries remain stored but are hidden from the Live tab.

### 10.5 Voice (bonus)
Browser `SpeechRecognition` / `webkitSpeechRecognition` with `lang = "en-IN"`, then the normal ask endpoint. Optional read-aloud with `speechSynthesis`. Hide the mic if unsupported.

## 11. Frontend

- Routes: `/` redirects to `/match/demo`; `/login`; `/signup`.
- Load `GET /api/matches/demo`, then open the socket with `since=lastSeq`.
- `useMatchSocket` owns connection, dedupe and gap filling. Keep the latest 100 balls in view state; reset views when `cycle` changes.
- Token in `localStorage`; clear it on 401.
- Render chat and commentary as plain text. Never `dangerouslySetInnerHTML`.
- Every panel has loading, empty and error states.

## 12. Security

- bcryptjs cost 10. JWT HS256, 7 days, `{sub, role}`.
- `requireAuth` and `requireRole('admin')` middleware.
- Parameterised SQL only. zod on every input.
- Secrets only in environment variables.

Environment: `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `GEMINI_MODEL_PRIMARY`, `GEMINI_MODEL_FALLBACK`, `SIMULATOR_ENABLED`, `BALL_INTERVAL_MS`, `BALL_RETENTION_HOURS`, `PORT`. G1 adds `REDIS_URL`.

## 13. Testing

- Unit: cricket rules, stats, bucket scoring, rate limiter, blocklist, commentary validator.
- Contract (Supertest): every endpoint in PRD section 4, including error codes.
- Realtime: replay while balls are being published; 50 clients receive every `seq`.
- `TEST_DATABASE_URL` must be a separate database, never production. Gemini is mocked.
- `scripts/loadtest.mjs <baseUrl>`: 50 sockets for 60 seconds; report gaps, and per-ball delay between first and last client and against `ts`.

## 14. Deployment

- Supabase project in Singapore. Use the **Session pooler** connection string (IPv4) with SSL. Pool size 5.
- Render web service in Singapore. Build `npm ci --include=dev && npm run build`; start `npm start`; health check `/api/health`; listen on `0.0.0.0:$PORT`.
- An uptime pinger calls `/api/health` every 5 minutes so the free service does not sleep.
- A redeploy drops sockets and the local process. Avoid deploying while being judged.

## 15. Walkthrough answers and scaling

**How does a reconnecting fan get missed balls?** Each ball has a gap-free `seq`. The client sends its last one; the server buffers live balls, replays stored ones, then flushes the buffer without duplicates (7.3). The client also detects gaps and refetches.

**How do you stop the AI inventing stats?** For Ask, the model only picks an intent; server code computes and words the answer. For commentary and summaries, the model sees only the facts and its output is checked against them.

**What breaks first at 100,000 fans?** The single Node process: memory and CPU to write every ball to every socket. Next, reconnect storms hitting the database, then the AI quota for moderation and ask.

Fixes: several socket servers behind a load balancer subscribed to Redis (G1); a separate single simulator process; an in-memory buffer of recent balls for replay; a leaderboard cached once per over; a paid AI tier and a moderation queue; static files on a CDN.
