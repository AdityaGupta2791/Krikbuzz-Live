# Krikbuzz Live: Product Requirements Document

Companion docs: `TECH_DESIGN.md` (how), `MODULES.md` (build order), `AGENTS.md` (agent rules).
If documents conflict, the **Required contract** (section 4) wins.

## 1. Goal

A mobile-first, real-time cricket match centre for an always-live demo match (id `demo`). Fans follow every ball live, predict the next over, chat, and ask questions about the match.

Priorities, in order: correct contract, reliable realtime, grounded AI, polish.

Constraints: free tiers only. 1–3 days to build.

## 2. Users and roles

| User | Can do |
|---|---|
| Visitor (not logged in) | View scoreboard, feed, scorecard, leaderboard, chat history |
| Fan | All of the above, plus predict, chat, ask |
| Admin | All of the above, plus simulate balls. Seeded from environment variables, never created through signup |

## 3. Scope and order

1. Mandatory M1–M7. Must be submission-ready before anything else starts.
2. Voice "Ask the match" (bonus).
3. G2: AI innings summary.
4. G1: Redis scaling across 2 instances.

Out of scope: real match data, payments, push notifications, offline PWA, password reset, email verification, Supabase Auth/Realtime/Storage/Edge Functions.

## 4. Required contract (do not change)

The judges' tests depend on these exact paths and shapes.

| Endpoint | Behaviour |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | `{ "token": "...", "user": {...} }` |
| `POST /api/auth/login` `{email,password}` | `{ "token": "...", "user": {...} }` |
| `GET /api/matches` | List of matches |
| `GET /api/matches/:id/balls?since=<seq>` | `{ "balls": [...] }`, every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Every ball is a JSON message with `"type": "ball"` and an increasing integer `seq` |
| `POST /api/matches/:id/predictions` `{innings, over, bucket}` | `bucket` is `"0-5"`, `"6-10"` or `"11+"` |
| `GET /api/matches/:id/leaderboard` | Leaderboard |
| `POST /api/matches/:id/chat` `{text}` | Post a chat message |
| `POST /api/matches/:id/ask` `{question}` | `{ "answer": "..." }` |
| `POST /api/matches/:id/simulate` | Admin only |

Authentication is a Bearer token. The demo match produces at least one ball every 3 seconds and loops forever.

## 5. Requirements and acceptance criteria

### M1: Auth and roles
- Sign up and log in with email and password (minimum 6 characters).
- Signup always creates a `fan`. A `role` field in the request body is ignored.
- Roles are enforced on the server.

Acceptance: duplicate email returns 409; wrong password 401; missing or bad token 401; fan calling simulate 403; password hashes are never returned.

### M2: Live feed and scoreboard
- Every delivery is stored with a `seq` that is unique and increasing per match. It never resets when the demo loops.
- Scoreboard shows runs, wickets, overs (legal balls only), run rate, and the target in the 2nd innings.
- Wides and no-balls add runs but do not count as legal balls.

Acceptance: the scoreboard matches the sum of stored deliveries after every ball; `balls?since=N` returns exactly the stored balls with `seq > N`, in order.

### M3: Realtime
- Every ball reaches every connected fan within 1 second.
- A reconnecting client sends its last `seq` and receives every missed ball, in order, before live ones, with no duplicates.

Acceptance: 50 clients on the live link see no gaps and each ball within 1 second; disconnect for 30 seconds, reconnect, and the `seq` sequence is contiguous.

### M4: Predictions and leaderboard
- Before each over, a fan predicts the runs bucket for the next over.
- Predictions lock when the over's first delivery is recorded.
- One prediction per fan per over.
- Points: 10 for the right bucket, 3 for an adjacent bucket, otherwise 0. Over runs include all extras.
- Leaderboard updates live after each over.

Acceptance: a second prediction returns 409; predicting a started over returns 409; each over is scored exactly once.

### M5: Fan chat
- Realtime chat per match, maximum 300 characters.
- Limit of 5 messages per 10 seconds per user (429).
- AI moderation blocks abuse (422). Blocked messages are never stored or broadcast. Covers English and Hinglish.
- Normal cricket banter ("what a killer yorker", "he got smashed") is allowed.

### M6: AI
- Commentary: one line for every ball, generated from that ball's data only. It never delays the live feed.
- Ask the match: answers only from stored data of the current match. The server computes every number. Questions the data cannot answer (predictions, opinions, career stats, other matches) are refused.

Acceptance: "who is the top scorer?" matches the scorecard; "who will win?" is refused.

### M7: Product quality
- Mobile-first, usable from 360px wide.
- Loading, empty and error states in every panel.
- Keyboard usable, labelled controls, visible focus.
- Score changes announced through a polite live region (wickets, boundaries, end of over; not every dot ball).
- Connection status visible: Live, Reconnecting, Catching up.

### Bonus: Voice "Ask the match"
- Mic button in the Ask panel, shown only where the browser supports speech recognition.
- The transcript is shown, sent to the existing ask endpoint, and the answer can be read aloud.
- Typed input always remains available.

### G2: Innings summary
- When an innings ends, show a short summary with exactly 3 highlights, based only on computed stats.

### G1: Scaling
- Two server instances share events through Redis pub/sub. A client on either instance receives every ball and chat message.

## 6. Screens

One match centre with a sticky scoreboard and these tabs:

| Tab | Content |
|---|---|
| Live | Last 6 balls, ball-by-ball feed with commentary, innings summary card |
| Scorecard | Batting and bowling tables per innings |
| Predict | Next-over picker, my predictions, leaderboard |
| Chat | Messages and input |
| Ask | Question input, answers, mic button |

Plus login and signup. Visitors see a login prompt on Predict, Chat and Ask.

## 7. Decisions on points the problem statement leaves open

These are our assumptions. List them in the README.

1. Over numbers are 1-based (1–20).
2. "3 for the next one" means an adjacent bucket on either side. `0-5` and `11+` are not adjacent.
3. Read endpoints and the WebSocket are public. All writes need a token.
4. The server accepts a prediction for any over that has not started. The UI offers only the next over.
5. The leaderboard is cumulative across demo loops.
6. Ball history is kept for 2 hours.
7. Teams and players are fictional.
8. `simulate` advances the demo by 1 ball. An optional `{ "balls": n }` (1–6) advances more.
9. If the moderation model is unavailable, the local word filter alone applies.
10. Known limitation: the demo script repeats, so a returning fan could remember outcomes.

## 8. Evaluation mapping

| Area | Points | Covered by |
|---|---|---|
| Auth and roles | 10 | M1 |
| Live feed and data model | 12 | M2 |
| Realtime | 20 | M3 |
| Predictions and leaderboard | 15 | M4 |
| Fan chat | 10 | M5 |
| AI features | 18 | M6 |
| Engineering | 15 | Contract and unit tests, docs, commits, M7 |
| Bonus | +30 | Voice "Ask the match" |

The walkthrough will ask how a reconnecting fan gets missed balls, how AI is stopped from inventing stats, and what breaks first at 100,000 fans. See `TECH_DESIGN.md` section 15.
