# Architecture

Velocity is a **modular monolith**: one deployable backend, one mobile app, one shared library. Inside each, code is grouped by business capability (module / feature), not by technical layer, and each group has a small public surface.

```
packages/geo-engine   Pure TypeScript game rules. No I/O, no framework. Used by both sides.
backend               One Express process, one MongoDB. Modules below.
mobile                One Expo app. Features below.
```

## Backend (`backend/src`)

```
server.ts, app.ts         Composition root: connect to Mongo, build services, mount routes, error handling.
config/                   Environment parsing (zod).
shared/
  errors.ts               ApiError, the one error type that becomes an HTTP response.
  db/                     Collection names, document types and indexes shared by the social modules.
modules/
  auth/                   Password hashing (scrypt) and JWT tokens. No database access.
  users/                  UserService: accounts, sign-in, profile photos, "who is this id".
  posts/                  PostService: share (validate, claim territory, publish), feed, edit, delete, likes.
  comments/               CommentService: list, add, edit, delete.
  territory/              CaptureService (write side: claim land, with cell locks) and TerritoryQuery (read side: map).
  social/                 HTTP layer (routes.ts) and SocialService, a thin facade that wires the modules above.
dev/                      Local-only tooling: embedded MongoDB (`npm run dev:local`) and demo data seeding.
```

### Rules
- **Dependencies point one way**: `social` (HTTP) → `posts`/`comments`/`territory` → `users` → `shared`. `users` knows nothing about posts. `comments` reaches posts only through `PostService.requirePost`.
- **A module owns its collections.** Only `UserService` reads `users`/`user_photos`; only `PostService` writes `posts`/`likes`; only `CommentService` writes `comments`. (Deleting a post also clears its comments, the single deliberate exception, done in `PostService.deletePost`.)
- **Routes contain no business rules**: they parse input with zod, call `SocialService`, and shape the response.
- **Game rules live in `geo-engine`**, never in the backend. The server re-measures every route from raw GPS points and trusts nothing the phone calculated.
- **Splitting later**: each module takes its collaborators in its constructor, so any of them can become its own service by replacing the injected class with a network client.

## Mobile (`mobile/src`)

```
features/
  tracking/    GPS recording: background task, SQLite route store, permissions, and the Play screen.
  community/   Feed, posts, comments, sharing: API client (api.ts), live polling, and its screens/.
  routes/      Saved routes and territories list, with the Routes screen.
  planner/     Route planning.
  map/         Map territory layers and viewport maths.
  profile/     Settings provider, profile logic, photo picker, and the profile screens/.
  auth/        Sign in / create account screen and input validation.
  demo/        Clearly labelled sample data.
shared/
  ui/          Theme, primitives, tab bar, action sheet, haptics. No feature imports.
  config/      Environment (API URL, Mapbox token).
```

### Rules
- A feature may import `shared/` and, when it must, another feature's non-UI code (for example `community` reads `profile/settings`). `shared/` never imports a feature.
- Logic that can be pure is kept free of React Native imports so it runs under Vitest (`TrackingService`, `RouteStore`, `likeSync`, `liveFeed`, and so on).
- `App.tsx` is the shell: it decides between the sign-in screen and the tabbed app. Navigation is state-based; there is no Expo Router.
- `index.ts` imports `features/tracking/backgroundTask` first, because the background location task must be defined at module scope before the app renders.

## Checks
`npm run typecheck` and `npm test` at the repo root cover all three workspaces.
