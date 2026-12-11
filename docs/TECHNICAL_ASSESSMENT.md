# Technical Assessment (Phase 1)

Date: 2026-12-11

## Existing implementation
The repository contained only `Plan.txt`. No code, git history, packages, Expo/Android config, backend, database or tests existed, so nothing was reused or overwritten.

## Environment (this machine)
| Tool | Status |
|---|---|
| Node 26.13.1 / npm 11.20.0 | Available |
| Git (MinGit) | Available (repo initialised) |
| JDK 17 | Available |
| Android SDK + adb | Available (`ANDROID_HOME` set); no device or emulator checked yet |
| Docker | **Missing** (not needed for tests; MongoDB runs in-process via mongodb-memory-server) |
| Database | **Switched to MongoDB** (see decision record in GAME_RULES.md) |

**Consequence:** PostGIS behaviour (ST_* functions, spatial locking, concurrent capture tests) cannot be verified on this machine until Docker Desktop or a local PostGIS is installed. Pure geometry (Turf) can be fully tested now.

## Established in Phase 1
- npm workspaces monorepo: `packages/geo-engine` (pure TS, shared), `backend` (Express 5 + Zod), `mobile` (Expo, added in Phase 2).
- Centralized, validated game rules: [gameRules.ts](../packages/geo-engine/src/gameRules.ts). All values are **proposed defaults**.
- Backend skeleton: helmet, rate limiting, 256 kb body cap, safe error envelope, validated env loading.
- `docker-compose.yml` for PostGIS 16 (unverified here: Docker missing).
- Verified: `tsc --noEmit` clean; 10 tests pass (4 rules, 6 backend).

## Missing functionality
Everything in phases 2-12: map, tracking, persistence, sessions API, validation, loop detection, polygons, territory engine, sync, auth integration, migrations.

## Technical risks
1. **Android background tracking** is the highest-risk area: Doze, OEM battery killers, foreground-service permissions (Android 14 requires `FOREGROUND_SERVICE_LOCATION`). Only verifiable on a physical device.
2. **Mapbox** needs a public access token (no secret download token with `@rnmapbox/maps` 10.x) and a custom dev build (not Expo Go).
3. **GPS noise** near the closure point can cause false loops or false rejections. Needs real traces to tune.
4. **GPS spoofing** cannot be fully prevented client-side; backend plausibility checks reduce but do not eliminate it.
5. **Concurrent captures** over overlapping areas need serialization; PostGIS cannot be tested locally yet.
6. **Turf vs PostGIS divergence:** Turf (planar/spherical approximations) and PostGIS geography areas can differ slightly. PostGIS is the source of truth for stored area.

## Dependencies
Installed: `@turf/turf`, `express`, `zod`, `pg`, `helmet`, `express-rate-limit`, `jsonwebtoken`, `vitest`, `supertest`, `tsx`, `typescript`.
Phase 2+: `expo`, `@rnmapbox/maps`, `expo-location`, `expo-task-manager`, `axios`, local storage (SQLite or MMKV), `expo-dev-client`.

## Recommended sequence
Following your priority (algorithms before UI polish), I propose reordering within the plan's phases without skipping any:

1. **Phase 1** (done): setup.
2. **Phases 6 + 7 + 8 (geometry part) first**, as pure TypeScript in `geo-engine`, fully unit-tested with synthetic GPS traces: validation pipeline, loop detection, polygon generation.
3. Phase 3-4: Expo app, tracking, local persistence (feeds real traces back into step 2).
4. Phase 5, 9: backend sessions and territory engine (needs PostGIS available).
5. Phase 2 (map UI), 10, 11, 12.

## Trade-offs
- **Shared `geo-engine` package** runs the same validation/loop logic on-device (live feedback) and on the server (authoritative). Cost: both must stay deterministic; the server never trusts the client result.
- **Turf for loop/validation, PostGIS for stored geometry and area:** Turf is fast to test without a DB; PostGIS is authoritative for overlap, union and area.
- **Express 5 + Zod** meets the fixed stack; no framework change needed.

## Decisions I need from you (business rules, not invented)
1. Takeover rule: what fraction of an enemy territory must a new loop cover to take it (proposed 50%)? Is it by overlap area or by whole territory?
2. Partial overlap: does the enemy territory get cut (ST_Difference) or stay whole?
3. Minimum loop area and distance per activity type (proposed 2,500 m², 300 m).
4. Authentication provider: is there an existing user system / JWT issuer? Until then the backend only verifies a JWT with `JWT_SECRET`.
5. Mapbox account: are access tokens available?
