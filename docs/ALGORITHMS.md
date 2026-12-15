# Route Validation, Loop Detection and Territory Capture

Code: [packages/geo-engine/src](../packages/geo-engine/src). Pure TypeScript, no I/O, deterministic. The same code is meant to run on the device (live feedback) and on the server (authoritative; the server never trusts the client's result).

## 1. Route validation ([validateRoute.ts](../packages/geo-engine/src/validateRoute.ts))
Input is untrusted. Output is a status plus structured reasons:

| Status | Meaning |
|---|---|
| `valid` | Clean enough to process automatically |
| `invalid` | Rejected: malformed data, or an impossible jump that did not recover |
| `suspicious` | Movement implausible for the activity (sustained high speed, many outliers) |
| `needs_verification` | Probably genuine but unreliable: poor accuracy, large GPS gaps, no accuracy reported |
| `incomplete` | Genuine but not capture-worthy yet: too short in time/distance, too few points |

Stages: size cap, sanitize, sort by timestamp (stable), drop duplicate timestamps, accuracy filter, gap analysis, duplicate-location and jump filter, speed profile, minimums.

Design choices that avoid falsely rejecting genuine users:
- **Isolated problems are dropped and counted, not fatal.** One glitched fix, a short accuracy dip, a bad first fix (the anchor is replaced) leave the route `valid`.
- **Gaps are measured on usable points before the duplicate filter**, so standing still is not mistaken for signal loss. Gaps only matter beyond `gps.maxGapFraction`.
- **Speed is accuracy-adjusted:** `max(0, distance - accuracyA - accuracyB) / dt`, measured both between consecutive fixes and over a `speedWindowSeconds` window. The window matters: with only the per-fix check, a 5 m accuracy hides any speed up to 10 m/s at 1 Hz (found and fixed during testing).
- **Distance is measured on the simplified path**, so GPS jitter, or a phone jiggled in place, does not add distance.

## 2. Loop detection ([loopDetection.ts](../packages/geo-engine/src/loopDetection.ts))
"Loop erasure" over a simplified path:
1. Project to a local metre grid; Douglas-Peucker simplification (`loop.simplifyToleranceM`).
2. Keep a working path that is always a simple (non-crossing) polyline. For each new point:
   - **Crossing:** if the new segment crosses/touches an earlier non-adjacent segment, the sub-path from the crossing to the end is a closed region (innermost crossing first).
   - **Proximity:** if the point is within `closureToleranceM` of an earlier segment and the path between them is at least `2*sqrt(pi*minArea)` long (the shortest perimeter that can enclose the minimum area), the path has returned to itself. If the closing edge cuts through earlier jitter, the closure moves to that crossing.
   - Each region is evaluated (simple ring, geodesic area via `@turf/area`, compactness `4*pi*A/P^2`) and then **removed from the path whether accepted or discarded**, so noise kinks and out-and-back spurs cannot corrupt later loops.
3. Accepted rings are counter-clockwise, closed GeoJSON `[lng, lat]`, coordinates rounded to 7 decimals.

**Complexity:** n cleaned points, m simplified points. Simplification O(n log n) average, O(n^2) worst. Walk O(m^2). Space O(n). `gps.maxPoints` (20,000) bounds the worst case; a 5,400-point noisy route ran in well under a second in tests.

**Why compactness:** a 600 m out-and-back with 12 m of GPS width "encloses" 7,200 m^2 and would pass the area test alone. Compactness (default >= 0.1) rejects it.

## 3. Territory capture ([captureEngine.ts](../packages/geo-engine/src/captureEngine.ts), [captureService.ts](../backend/src/modules/territory/captureService.ts))
Two layers.

**Planner (pure, deterministic).** Input: the captor's loops and the latest active territories. Output: which territories to create, change or retire, plus a history entry for each. For each loop, in route order:
1. Per enemy territory: `ratio = area(loop âˆ© enemy) / area(enemy)`. Captured if `ratio >= takeoverMinOverlapFraction`. Touching-only or sub-1 mÂ² overlaps are ignored.
2. Claimable land = loop minus the enemy territories that were *not* captured.
3. Captured enemies are cut (`enemy âˆ’ loop`): the largest remaining piece keeps the id, other pieces become new territories (`split`), pieces under `minFragmentAreaM2` are dropped and recorded (`fragment_dropped`), nothing left means `lost` (retired, not deleted). A cut can leave a hole or several pieces.
4. Claimable land is unioned with the captor's overlapping territories; each connected piece becomes one territory (`claimed` or `expanded`; extras are `merged` away).
Invalid loop geometry throws and plans nothing; nothing is silently repaired.

**Service (MongoDB, transactional).** One transaction per session:
1. Write one lock document per 0.01Â° grid cell the loops cover (sorted). Two captures sharing any land share a cell, so they conflict and one retries against the other's committed result. Writing the locks *before* reading is what makes the later read current.
2. Re-check idempotency (unique index on `capture_events.sessionId`; unique `{userId,key}` on idempotency records).
3. Read active territories with `` on a `2dsphere` index (a candidate filter; the planner decides with exact geometry).
4. Plan, then write territories, history, the capture event (which also stores the validated route's loops and stats as route history) and the idempotency record.
Retired territories are kept with their geometry removed; `territory_history` keeps previous and new geometry for audit.

Verified (integration tests, real MongoDB replica set): 10 concurrent submissions of one session award once; overlapping claims by two users stay disjoint and lose no land; simultaneous takeovers form a consistent ownership chain; a failure after the territory write rolls back everything. Mutation check: with the lock writes removed, the overlapping-claims test fails (3,256 mÂ² double-claimed), so the locks are doing real work.

**Trade-offs.** Per-cell locks serialize only nearby captures (distant ones run in parallel), but a capture spanning many cells holds many locks, hence `maxLockCells`. Which of two simultaneous overlapping captures "wins" depends on commit order, not request time; the outcome is always consistent but can differ between runs. MongoDB has no foreign keys or CHECK constraints, so integrity rests on validators, unique indexes, the service and tests.
## 4. Known limitations (honest list)
- **Tested on synthetic traces only** (seeded Gaussian noise, squares, triangles, figure-eights). Real GPS noise is correlated and has multipath spikes near buildings. All thresholds are engineering estimates and must be tuned with real recordings.
- **Closure at the first point inside the tolerance**, not the closest approach. A loop can lose up to ~25 m of corner. A "closest approach" scan was tried and removed because it follows a shared out-and-back approach street and produces overlapping rings.
- **Lapping the same loop twice** yields two near-identical loops; the territory engine must union/deduplicate them.
- **Accuracy allowance can be abused:** a spoofer who reports poor accuracy gains at most the allowance per window. GPS spoofing cannot be fully prevented from data the client controls.
- **`needs_verification` has no workflow yet:** it is never auto-eligible; what happens next (manual review, extra evidence) is undecided.
- Compactness (0.1), speed window (20 s), outlier fractions and similar are new engineering defaults, not product-approved rules.
- Replay protection (duplicate route submissions) belongs to the backend idempotency layer and is not in this package.
- **Capture service is not yet wired to HTTP or auth.** It takes a server-computed `RouteAnalysis` and a verified `userId` from its caller. Play sessions, stored raw route points, the REST endpoints and JWT verification are Phase 5.
- **Concurrency was tested on a single-node in-memory replica set.** Multi-node replica sets and sharded clusters were not exercised. Write conflicts and retries use the driver's standard transaction retry.
- **Several loops that each take under 50% never capture** (e.g. 40% then another 40% of the same enemy territory), because each loop is judged on its own against the state left by the previous one. This follows from "process every loop independently"; say if you want cumulative overlap instead.
- **Dropped slivers become unowned** (recorded in history as `fragment_dropped`).
- **Dense areas:** the candidate read loads every active territory inside the loops' bounding box into memory. Fine for pilots; very dense maps would need a tighter query or a size cap.
- **All capture tests use synthetic geometry** (rectangles, plus noisy synthetic GPS traces for one end-to-end test). No real-world map data and no real-device routes.
