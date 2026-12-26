# Krikbuzz Live: Architecture

A real-time cricket match centre for a looping demo T20. One Node service serves the React app, the REST API and the WebSocket, backed by Postgres on Supabase and Gemini for AI features.

## 1. System diagram

```mermaid
flowchart TB
  Client["React client (Vite)"]

  subgraph Render["One Render web service"]
    Routes["Express routes and controllers"]
    Services["Services: auth, ball, prediction, chat, ask, summary"]
    Rules["Pure cricket rules and stats"]
    Ticker["Simulator ticker (2.5 s)"]
    Bus["In-memory event bus"]
    Hub["WebSocket hub (/ws)"]
    Worker["Commentary worker"]
    Gemini["Gemini client: queue and fallback"]
    Repos["Repositories (SQL)"]
  end

  DB[("Supabase Postgres")]
  Model["Gemini Flash-Lite"]
  Ping["GitHub Actions health ping"]

  Client -->|REST| Routes
  Client <-->|WebSocket| Hub
  Routes --> Services
  Ticker --> Services
  Services --> Rules
  Services --> Repos
  Repos --> DB
  Services --> Bus
  Worker --> Repos
  Worker --> Bus
  Bus --> Hub
  Services --> Gemini
  Worker --> Gemini
  Gemini --> Model
  Ping -->|every 5 min| Routes
```

Server code is layered as routes → controllers → services → repositories. SQL lives only in repositories. Cricket rules and match statistics are pure functions in `server/src/cricket/`.

## 2. Ball pipeline

```mermaid
sequenceDiagram
  participant T as Ticker or admin simulate
  participant B as BallService
  participant DB as Postgres
  participant H as Event bus and hub
  participant C as Fans

  T->>B: recordNext(demo)
  B->>DB: BEGIN, lock match row FOR UPDATE
  B->>B: apply the next scripted delivery
  B->>DB: insert ball, update match state and last_seq
  B->>DB: score predictions if the over ended
  B->>DB: COMMIT
  B->>H: publish ball (and leaderboard if scored)
  H->>C: send to every connected fan
```

- A ball is committed before it is published.
- Calls for one match are queued in process, and the row lock protects `seq` in the database, so `seq` increases without gaps.
- Each ball carries the score after it, so clients never recalculate the scoreboard.
- The ball pipeline never waits for AI. A ball goes out with its cached AI line or a template line. A later AI line updates the stored ball and is sent as a `commentary` message.
- The match script has 252 deliveries and loops. `cycle` increases on each loop and `seq` never resets.

## 3. Realtime and reconnect

A reconnecting fan connects to `/ws?matchId=demo&since=<last seq>`.

```mermaid
sequenceDiagram
  participant C as Client
  participant H as WebSocket hub
  participant DB as Postgres

  C->>H: connect with since=41
  H->>H: register client as replaying
  Note over H: new live events are buffered
  H->>DB: read balls with seq greater than 41
  DB-->>H: missed balls in order
  H-->>C: replay in chunks of 200
  H-->>C: flush buffer, skipping duplicates
  Note over C,H: live from here
```

The client is registered **before** the database query. A ball committed before the query is in the result, and a ball published afterwards is in the buffer, so none is lost between them.

Client safeguards:
- Balls already seen are ignored. On a gap, the client fetches `/balls?since=` over REST.
- If no new ball arrives for 10 seconds, it reconnects.
- Reconnects back off from 0.5 s to 5 s with jitter, and also run when the browser comes back online or the tab becomes visible.

Server safeguards: a ping every 30 seconds, termination of clients with more than 1 MB unsent, and close code 1012 on shutdown.

## 4. Predictions

- A prediction is accepted only for an over that has not started. The check locks the match row `FOR SHARE`, so it cannot interleave with the ball writer.
- A unique constraint allows one prediction per fan per over per cycle.
- During the final over, a prediction for innings 1, over 1 goes to the next cycle.
- The over is scored in the same transaction as its last ball: 10 for the right bucket, 3 for an adjacent one, otherwise 0.
- The leaderboard is cumulative across cycles and ordered by points, exact hits, then name.

## 5. AI features

| Feature | What the model does | How it is kept grounded | If the model fails |
|---|---|---|---|
| Commentary | Writes lines in batches of 20 from delivery facts | Lines with digits, "four", "six", "wicket", "out" or an unrelated player name are rejected | Template line |
| Ask the match | Classifies questions the local matcher does not recognise | It returns only an intent. Server code computes the figures and words the answer | Questions the local matcher does not know are refused |
| Chat moderation | Returns allow or block | A local word list runs first | Local word list only |
| Innings summary | Writes a summary and 3 highlights | Receives computed facts only. Digits not found in the facts are rejected | Template summary |

All calls go through one client. Each model has its own queue (at most 14 starts a minute, one request at a time) with priority moderation, ask, commentary, summary. The fallback model is tried on rate limits and server errors. Timeouts also use the fallback, except for moderation.

## 6. Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has

  users {
    uuid id PK
    text email UK
    text name
    text password_hash
    text role
  }
  matches {
    text id PK
    text title
    jsonb teams
    integer last_seq
    integer cycle
    integer script_pos
    jsonb state
  }
  balls {
    text match_id PK
    integer seq PK
    integer cycle
    smallint innings
    smallint over_no
    jsonb payload
    text commentary
    text commentary_source
    text commentary_key
  }
  predictions {
    uuid id PK
    uuid user_id FK
    text match_id FK
    integer cycle
    smallint innings
    smallint over_no
    text bucket
    smallint points
  }
  chat_messages {
    bigint id PK
    text match_id FK
    uuid user_id FK
    text body
  }
  commentary_cache {
    text key PK
    text body
    text model
  }
  innings_summaries {
    text key PK
    text match_id FK
    integer cycle
    smallint innings
    text facts_hash
    text summary
    jsonb highlights
    text source
  }
```

- `balls.payload` is the exact message sent to clients, so replay returns the same object.
- `commentary_cache.key` is a hash of a delivery's facts, referenced by `balls.commentary_key`.
- `predictions` is unique on `(user_id, match_id, cycle, innings, over_no)`.
- Balls older than 2 hours are deleted every 10 minutes.
- Row level security is enabled with no policies on every table, which blocks Supabase's public Data API. The server connects directly as the table owner.
- Migrations are plain SQL files applied at startup under an advisory lock.

## 7. Security

- Passwords are SHA-256 pre-hashed, then stored with bcrypt (cost 10).
- JWT (HS256, 7 days). Roles are checked on the server, and signup always creates a fan.
- Input is validated with zod and SQL is parameterised.
- Chat allows 5 messages per 10 seconds per user. Ask allows 10 questions per minute.
- Secrets come from environment variables.

## 8. Trade-offs

| Decision | Why | Cost |
|---|---|---|
| One service for app, API and WebSocket | One URL, no CORS, simple to run on a free tier | Single point of failure. A deploy drops sockets, and a free instance can sleep |
| In-memory event bus and rate limits | Simple and fast. Redis scaling (G1) was not built | Runs as one instance. Limits reset on restart |
| Replay from Postgres | One source of truth | Many reconnects at once load the database |
| Whole ball stored as JSON | Replay is exact and the score travels with the ball | Duplicated data |
| 2 hours of ball history | Fits free storage | Older balls cannot be replayed |
| Commentary cached by delivery facts | A few batch calls cover the looping match | Identical deliveries share a line, and lines lack match context |
| Strict commentary checks | Blocks numbers and unrelated players | Rejects some good lines, and cannot catch every wrong description |
| Ask uses fixed question types | Figures cannot be invented | Unusual questions are refused. Answers default to the current innings |
| Moderation falls back to a word list | Chat keeps working without Gemini | The list catches less than the model |
| One queued Gemini request at a time per model | Stays within free limits | Under load, chat posts wait for moderation |
| Summaries generated every cycle | Tied to that cycle's stored balls | Repeats identical Gemini calls on each loop |
| Token in `localStorage` | Simple Bearer auth | Readable by script if the site had an XSS flaw |

## 9. What breaks first at 100,000 fans?

1. **WebSocket fan-out.** One Node process must write every event to every socket, limited by CPU and memory.
2. **Reconnect storms.** Each reconnect runs a replay query.
3. **AI quota.** Chat moderation and Ask would exceed the free limits.

The path forward: several socket servers subscribed to Redis pub/sub (the `EventBus` interface is where it plugs in), a single separate simulator, recent balls cached in memory for replay, a cached leaderboard, and a paid AI tier with a moderation queue.
