# Velocity: GPS Territory Capture Fitness Game

Walk, run or cycle a closed loop to claim real-world territory. See [Plan.txt](Plan.txt) for the full spec and [docs/TECHNICAL_ASSESSMENT.md](docs/TECHNICAL_ASSESSMENT.md) for current status.

## Layout
- `packages/geo-engine`: shared pure-TypeScript game rules, route validation, loop detection, polygon generation
- `backend`: Node.js + Express + Zod API (MongoDB)
- `mobile`: Expo app (Play, Routes, Community, Profile)

It is a modular monolith. Backend modules (`users`, `posts`, `comments`, `territory`) and mobile features (`tracking`, `community`, `routes`, `profile`, `auth`) are described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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

## Run the app on a phone
Start both of these and leave them running, with the phone on the same Wi-Fi:
```powershell
npm run dev:local -w @fitness/backend   # port 3000: API, its own database and sample players
cd mobile; npx expo start --dev-client  # port 8081: app code
```
Install a debug build of the app, open it and enter `http://<this PC's Wi-Fi address>:8081`. The app finds the API on port 3000 of the same address. Set `EXPO_PUBLIC_API_URL` to use another server; release builds require it.

The sample players are in central Delhi. To move them near you: `npm run dev:local -w @fitness/backend -- --reseed --near=<lat>,<lng>`. Their posts are labelled DEMO.

## Environment variables
See [.env.example](.env.example). Never commit `.env`.

## Status
Built: route validation, loop detection, the territory capture engine on MongoDB ([docs/ALGORITHMS.md](docs/ALGORITHMS.md), rules in [docs/GAME_RULES.md](docs/GAME_RULES.md)), GPS tracking, maps, sign-up and sign-in, the HTTP API and the community feed (posts, likes, comments, profile photos).

Accounts use an email and password (stored as a salted scrypt hash). Not built: password reset and email verification, deleting an account, reporting or blocking users, following friends, a hosted server. Real-device GPS testing is still required before the thresholds are treated as production-ready.
