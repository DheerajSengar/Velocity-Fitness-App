# GPS Territory Capture Fitness Game

Walk, run or cycle a closed loop to claim real-world territory. See [Plan.txt](Plan.txt) for the full spec and [docs/TECHNICAL_ASSESSMENT.md](docs/TECHNICAL_ASSESSMENT.md) for current status.

## Layout
- `packages/geo-engine`: shared pure-TypeScript game rules, route validation, loop detection, polygon generation
- `backend`: Node.js + Express + Zod API (MongoDB)
- `mobile`: Expo app (added in a later phase)

## Setup (Windows PowerShell)
```powershell
npm install
Copy-Item .env.example .env   # then edit the values
npm run typecheck
npm test
```

Start the database (requires Docker Desktop; tests do NOT need it, they use an in-process MongoDB replica set):
```powershell
docker compose up -d mongo
```

Run the backend (set `MONGODB_URI` and `JWT_SECRET` first):
```powershell
npm run dev -w @fitness/backend
```

## Environment variables
See [.env.example](.env.example). Never commit `.env`.

## Status
Done and tested: setup, route validation, loop detection, territory capture engine on MongoDB ([docs/ALGORITHMS.md](docs/ALGORITHMS.md), rules in [docs/GAME_RULES.md](docs/GAME_RULES.md)). Not built: HTTP API and auth wiring, play sessions, Expo app, GPS tracking, map, offline sync. All tests use synthetic data; real-device GPS testing is still required before the thresholds are treated as production-ready.
