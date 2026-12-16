# Architecture Blueprint — Fitness Game ("Velocity")

A monorepo territory-capture fitness game built with **React Native / Expo** (`mobile`), **Node.js / Express / MongoDB** (`backend`), and a shared geospatial loop-detection & territory engine (`packages/geo-engine`).

---

## 1. Full Tree Hierarchy

```text
Fitness Game/
├── ARCHITECTURE.md                     # Single source of architectural truth
├── package.json                        # Root npm workspaces config (packages/*, backend, mobile)
├── docker-compose.yml                  # Local MongoDB & service orchestration
├── packages/
│   └── geo-engine/                     # @fitness/geo-engine: pure TS geospatial rules & geometry
│       └── src/
│           ├── index.ts                # Public exports for mobile & backend
│           ├── types.ts                # GpsPoint, ActivityType, DetectedLoop, ValidationResult
│           ├── geometry.ts             # Haversine distance, bearings, bounding math
│           ├── smoothing.ts            # Chaikin / path smoothing for lines and rings
│           ├── loopDetection.ts        # Closed-loop detection from GPS traces
│           ├── validateRoute.ts        # Speed, duration, and anti-cheat validation
│           ├── processRoute.ts         # Unified route analysis pipeline
│           ├── territoryGeometry.ts    # Polygon area, union, and difference helpers
│           ├── clipping.ts             # Polygon clipping wrappers
│           ├── captureEngine.ts        # Territory capture & steal calculation
│           ├── gameRules.ts            # Activity-specific thresholds and rules
│           └── testing/                # Deterministic GPS trace & territory fixtures
├── backend/                            # @fitness/backend: REST API & MongoDB persistence
│   └── src/
│       ├── server.ts                   # HTTP entrypoint
│       ├── app.ts                      # Express app wiring & middleware
│       ├── config/env.ts               # Environment validation
│       ├── dev/                        # Local dev runner & seed scripts
│       ├── shared/
│       │   ├── errors.ts               # Typed HTTP error classes
│       │   ├── observability.ts        # Structured JSON logger, X-Request-Id middleware, Prometheus metrics
│       │   ├── observability.test.ts   # Unit tests for logger and metrics
│       │   └── db/socialCollections.ts # MongoDB collections for social/auth
│       └── modules/
│           ├── auth/                   # Password hashing & JWT/token management
│           ├── users/                  # User profiles & avatars
│           ├── posts/                  # Route sharing, post CRUD, share geometry
│           ├── comments/               # Post comments
│           ├── social/                 # Social routes & feed aggregation
│           └── territory/              # Territory locking, capture, and viewport queries
└── mobile/                             # @fitness/mobile: Expo React Native app
    ├── App.tsx                         # Root shell, font loading, auth gate, screen & tab routing
    └── src/
        ├── shared/
        │   ├── config/env.ts           # Mapbox & API URL env validation
        │   ├── observability/
        │   │   ├── telemetry.ts        # Client-side event ring buffer & global JS error capture
        │   │   └── telemetry.test.ts   # Unit tests for mobile telemetry
        │   └── ui/
        │       ├── theme.ts            # Dark palette, Inter font families, safe-area insets
        │       ├── haptics.ts          # expo-haptics wrappers (tap, selection, success, warning, error, hold ticks)
        │       ├── haptics.test.ts     # Unit tests for haptic wrappers
        │       ├── holdTicks.ts        # Progressive haptic tick timing curve
        │       ├── animations.tsx      # Reusable fade, slide, press-scale, and pulse primitives
        │       ├── primitives.tsx      # Drawn icons, RoundButton, PillButton, HoldButton, Chip, Stat, AreaReadout
        │       ├── components.tsx      # Feather Icon, Avatar, ScreenShell, Segmented
        │       ├── ActionSheet.tsx     # Animated bottom-sheet modal menu
        │       └── TabBar.tsx          # Bottom 4-tab navigation bar
        └── features/
            ├── auth/
            │   ├── AuthScreen.tsx      # Login / Sign-up flow
            │   └── validate.ts         # Email & password validation
            ├── tracking/
            │   ├── PlayScreen.tsx      # Live Mapbox map, GPS badge, active/paused/summary sheets
            │   ├── useTracking.ts      # React hook binding TrackingService state
            │   ├── trackingService.ts  # Singleton recording lifecycle & SQLite persistence
            │   ├── routeStore.ts       # SQLite route & point storage
            │   ├── liveTrack.ts        # Live distance, speed, GPS quality estimation
            │   ├── liveArea.ts         # Live loop & area estimation
            │   ├── fixes.ts            # GPS fix filtering
            │   ├── permissions.ts      # Foreground/background location & motion permissions
            │   ├── backgroundTask.ts   # Expo TaskManager background location handler
            │   └── runtime.ts          # Singleton TrackingService instance
            ├── map/
            │   ├── TerritoryLayer.tsx  # Mapbox territory polygon fill/line layers
            │   ├── useTerritories.ts   # Viewport-based territory fetching
            │   └── viewport.ts         # Bounding box helpers
            ├── routes/
            │   ├── RoutesScreen.tsx    # Saved routes browser, demo loader, & route planner
            │   ├── useRoutes.ts        # Route list & demo data hook
            │   └── routeSummary.ts     # Route summary formatting
            ├── planner/
            │   └── planner.ts          # Manual & auto-loop route planning logic
            ├── community/
            │   ├── api.ts              # Social & territory HTTP client
            │   ├── runtime.ts          # Singleton SocialApi instance & photo helpers
            │   ├── format.ts           # Time ago, area, duration, share text formatters
            │   ├── likeSync.ts         # Optimistic like synchronization
            │   ├── liveFeed.ts         # Polling feed merge logic
            │   ├── staticMap.ts        # Static route preview geometry
            │   ├── usePolling.ts       # Interval polling hook
            │   ├── writeGuard.ts       # Prevents stale poll overwrites during writes
            │   └── screens/
            │       ├── CommunityScreen.tsx # All/Mine feed with pull-to-refresh & new-posts pill
            │       ├── PostCard.tsx    # Feed & detail post card with stats & actions
            │       ├── PostScreen.tsx  # Post detail & comments
            │       ├── ShareScreen.tsx # Share recorded route & claim territory
            │       ├── EditPostScreen.tsx # Edit post title/caption
            │       ├── PostFields.tsx  # Shared post form fields
            │       └── RouteImage.tsx  # SVG/Canvas-free route preview card
            ├── demo/
            │   ├── demoCenter.ts       # Demo territory center coordinates
            │   └── demoData.ts         # Local demo route & territory generator
            └── profile/
                ├── settings.tsx        # SettingsProvider context (name, photo, units, activity)
                ├── profileLogic.ts     # Units conversion, avatar colors, initials
                ├── photoPicker.ts      # Image picker & manipulator
                └── screens/
                    ├── SettingsScreen.tsx     # Profile header & expandable settings sections
                    ├── ProfileStatsScreen.tsx # Lifetime stats & territories
                    ├── EditProfileScreen.tsx  # Name & avatar editor
                    └── FaqScreen.tsx          # In-app FAQ
```

---

## 2. Architectural Layers

1. **Domain & Geospatial Core (`@fitness/geo-engine`)**: Pure TypeScript, zero runtime platform dependencies. Handles GPS trace validation, loop detection, polygon smoothing, and territory capture/stealing math.
2. **Backend API (`@fitness/backend`)**: Express + MongoDB. Authenticates users, stores posts/comments/likes, and acts as the authoritative validator for territory claims.
3. **Mobile Data & Services (`mobile/src/features/*/runtime.ts`, `trackingService.ts`, `api.ts`, `routeStore.ts`)**: Local SQLite persistence for offline-first GPS recording, plus Axios HTTP client for social/territory sync.
4. **State & Context (`SettingsProvider`, `useTracking`, `useRoutes`, `useTerritories`)**: React hooks and context bridging singleton services to UI screens.
5. **UI & Design System (`mobile/src/shared/ui/*`, `App.tsx`, `features/*/screens/*`)**: Dark-mode royal-blue theme (`colors`, `fonts`, `insets`), custom drawn icons, animated transitions/fades, and progressive haptic feedback (`expo-haptics`).

---

## 3. Data Flow & State Lifecycle

```mermaid
flowchart LR
    GPS["Device GPS / Background Task"] --> TS["TrackingService (Singleton)"]
    TS --> SQLite["expo-sqlite (RouteStore)"]
    TS --> Geo["@fitness/geo-engine (Live Area & Validation)"]
    TS --> Play["PlayScreen (UI + Haptics)"]
    Play -->|"Share & Claim"| Share["ShareScreen"]
    Share --> API["SocialApi (Axios)"]
    API --> Backend["Express + MongoDB"]
    Backend -->|"Re-validates via geo-engine"| Territory["Territory Collection"]
    Territory --> Map["TerritoryLayer (Mapbox)"]
    Backend --> Feed["CommunityScreen / PostCard"]
```

---

## 4. Feature-to-File Fast Lookup Matrix

| Feature / Concern | Primary Files |
| :--- | :--- |
| **App Shell & Navigation** | `mobile/App.tsx`, `mobile/src/shared/ui/TabBar.tsx` |
| **Observability & Telemetry** | `backend/src/shared/observability.ts`, `backend/src/app.ts`, `mobile/src/shared/observability/telemetry.ts` |
| **Theme, Animations & Haptics** | `mobile/src/shared/ui/theme.ts`, `mobile/src/shared/ui/animations.tsx`, `mobile/src/shared/ui/haptics.ts`, `mobile/src/shared/ui/primitives.tsx`, `mobile/src/shared/ui/components.tsx`, `mobile/src/shared/ui/ActionSheet.tsx` |
| **Authentication** | `mobile/src/features/auth/AuthScreen.tsx`, `mobile/src/features/auth/validate.ts` |
| **Live Tracking & Play Map** | `mobile/src/features/tracking/PlayScreen.tsx`, `mobile/src/features/tracking/useTracking.ts`, `mobile/src/features/tracking/trackingService.ts` |
| **Saved Routes & Route Planner** | `mobile/src/features/routes/RoutesScreen.tsx`, `mobile/src/features/planner/planner.ts` |
| **Community Feed & Posts** | `mobile/src/features/community/screens/CommunityScreen.tsx`, `mobile/src/features/community/screens/PostCard.tsx`, `mobile/src/features/community/screens/PostScreen.tsx`, `mobile/src/features/community/screens/ShareScreen.tsx` |
| **Profile & Settings** | `mobile/src/features/profile/screens/SettingsScreen.tsx`, `mobile/src/features/profile/screens/ProfileStatsScreen.tsx`, `mobile/src/features/profile/screens/EditProfileScreen.tsx`, `mobile/src/features/profile/settings.tsx` |
| **Territory Engine** | `packages/geo-engine/src/captureEngine.ts`, `packages/geo-engine/src/loopDetection.ts`, `packages/geo-engine/src/validateRoute.ts` |
