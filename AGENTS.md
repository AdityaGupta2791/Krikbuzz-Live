# AGENTS.md

Project: Krikbuzz Live, a real-time cricket match centre.
Before changing code, read `docs/PRD.md`, `docs/TECH_DESIGN.md` and `docs/MODULES.md`.

## How to work
- Build one module from `docs/MODULES.md` at a time. Stop when its "Done when" checks pass. Do not start the next one until asked.
- Never change the required contract (PRD section 4).
- If the docs are unclear or contradict each other, ask. If a decision changes, update the doc in the same commit.

## Code rules
- TypeScript strict. No `any` without a comment saying why.
- Layers: routes → controllers → services → repositories. SQL lives only in repositories and is parameterised.
- Cricket rules and stats are pure functions in `server/src/cricket/`.
- Validate all input with zod.
- Use plain `ws`. No Socket.IO.
- Never await an AI call on the ball pipeline.
- Numbers shown to users come from server code, never from a model.
- Do not add a dependency without saying why.

## Commands
`npm run dev`, `npm run build`, `npm test`, `npm run lint`, `npm run loadtest -- <url>`
(Module 0 creates these scripts.)

## Git
- Suggest me small commits with clear messages when i ask, dont commit ill do it.
- Never commit secrets. Keep `.env.example` current.

## Before saying a module is done
- Lint, test and build pass.
- Go through the module's "Done when" list.
- State clearly anything you could not verify, such as live deployment checks.
