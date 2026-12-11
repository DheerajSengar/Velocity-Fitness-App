# Mobile GPS tracking (Plan phases 2–4)

What the Expo app does today, how it does it, and, just as important, what has **not** been verified.

## Scope

| Phase | Status |
|---|---|
| 2 Map (Mapbox) | Implemented. Bundles; **not rendered on a device or emulator yet.** |
| 3 Permissions + live tracking | Implemented. Logic unit-tested; **not run on a real device.** |
| 4 Recording + local persistence | Implemented (SQLite). Store logic tested against real SQLite via Node. |
| 5+ Upload, auth, capture result screen, offline sync | **Not started.** The summary screen is a local preview and submits nothing. |

## Architecture

```
index.ts ── imports backgroundTask.ts (TaskManager.defineTask at module scope)
App.tsx ── PlayScreen ── useTracking() ── TrackingService ── RouteStore ── SqlDriver ── expo-sqlite
                                              │
                                              └── LocationPlatform ── ExpoLocationPlatform
                                                     background: startLocationUpdatesAsync + foreground service
                                                     foreground: watchPositionAsync
```

- `TrackingService` (pure orchestration) and `RouteStore` (SQL) have no React Native imports, so they run under Vitest. Tests drive the real SQL through `node:sqlite` (`testing/nodeSqliteDriver.ts`, test-only).
- `runtime.ts` is a process-wide singleton shared by the UI and the background task. The task can run with no screen mounted, so it builds the whole stack itself.
- Every batch of fixes, from either the task or the foreground watcher, goes through `TrackingService.ingest` and the store's single write queue, so sequence numbers cannot collide.

## Permissions

Order matters on Android and is enforced in `permissions.ts`:

1. Foreground location (`ACCESS_FINE_LOCATION`).
2. Background location (`ACCESS_BACKGROUND_LOCATION`), a separate prompt on Android 11+.
3. `POST_NOTIFICATIONS` (Android 13+), so the foreground-service notification is visible.

`decideTracking` (pure, tested) maps the result to a mode:

| Foreground | Background | Result |
|---|---|---|
| granted | granted | `background`: foreground service + task, survives screen lock |
| granted | not granted | `foreground`: works only while the app is open; UI shows a warning |
| not granted / GPS off | any | cannot track; the UI says why |

Permissions are re-read whenever the app returns to the foreground, so a revocation in system settings is noticed.

## What is stored

Every structurally valid, strictly time-ordered fix. **Low-accuracy and stationary fixes are kept on purpose:** the server uses them for gap analysis and the poor-GPS ratio, and dropping them on the device would hide the evidence it judges the route by. Rejected: malformed values, `(0,0)`, duplicate or older timestamps. OS "unknown" values (`-1`) are stored as absent.

`distanceInterval` is `0` with a 1 s `timeInterval`: a user waiting at a crossing keeps producing heartbeat fixes instead of looking like a GPS outage.

The on-screen line and distance use a separate, stricter display filter (`liveTrack.ts`: accuracy ≤ 30 m, jitter floor, speed-limit jump rejection with re-anchoring). The on-screen distance is an approximation; the server's number is authoritative.

The Android `mocked` flag is stored. The engine turns it into the `mock_location_reported` suspicious reason, which makes a route ineligible for automatic capture. It is client-reported and therefore only a signal, not proof.

## Local schema (`PRAGMA user_version = 1`)

`sessions(id, activity, status active|interrupted|finished, tracking_mode, started_at, ended_at, last_seq, interruptions)` and `points(session_id, seq, lat, lng, ts, accuracy, speed, altitude, heading, mocked, synced, PRIMARY KEY(session_id, seq), UNIQUE(session_id, ts))`. `synced` and the deterministic `seq` are there for the Phase 10 upload; nothing reads them yet. A database from a newer app version is refused rather than modified.

## Recovery

On start, `recover()` looks for an unfinished session. If it was `active` but OS tracking is no longer running (app killed, reboot, permission revoked) it is marked `interrupted`. The user then chooses **Resume**, **Finish with what was recorded**, or **Discard**. Nothing is resumed or deleted silently. After a resume the points before and after the break stay in one route; the break is visible to server-side gap analysis.

## Known limitations (read before relying on this)

- **Tracking stops if the user swipes the app away, and does not restart by itself.** This is Android/Expo behaviour, and some manufacturers (Xiaomi, Huawei, Samsung battery "optimisation") are stricter still. The app detects it afterwards and offers recovery; it cannot prevent the gap.
- **Not verified on any device.** Unit tests cover the logic with fakes. Nothing here has been run with a real GPS, with the screen locked, or on an OEM with aggressive battery management. The Plan requires real-device walking/running/cycling tests before any threshold is treated as production-ready.
- Mapbox rendering, permission dialogs and the foreground-service notification are verified only to the extent that the app **bundles** and the **generated Android manifest** contains the permissions.
- Play Store: `ACCESS_BACKGROUND_LOCATION` and foreground-service location require a declaration and justification in Play Console review. Not done.
- The Android application id `com.fitnessgame.play` and app name "Fitness Game" are **placeholders** and must be confirmed before any store or signing setup. They are hard to change later.
- `newId()` in `runtime.ts` uses `Math.random` for session ids. They are idempotency keys only; the server never trusts client ids as identity.
- expo-location also ships a newer background API in SDK 58 (`BackgroundSession`). It is not in the public docs yet, so the documented task API is used.
- `npm audit` reports 3 moderate vulnerabilities in the install; not yet triaged.

## Running it

```powershell
copy .env.example mobile\.env        # then edit: public pk.* Mapbox token only
cd mobile
npx expo prebuild --platform android  # generates android/ (git-ignored)
npx expo run:android                  # needs an emulator or USB device; Expo Go cannot run Mapbox
npm test; npm run typecheck
```

The app needs a custom dev build because `@rnmapbox/maps` and background location are native code.

## Activity recognition (added)

ACTIVITY_RECOGNITION is declared in app.json and requested at runtime (Android 10+) after the location prompts. It is optional: tracking never depends on it, and **nothing reads motion/step/activity data yet**. Using it later (e.g. as an anti-cheat signal) would be a new game rule needing your approval. Declaring it also needs a Play Console permissions declaration. Changing the manifest requires a new native build; the already-installed APK does not have this permission.
