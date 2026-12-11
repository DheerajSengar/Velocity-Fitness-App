# Game Rules: Final Behaviour and Open Ambiguities

Status: **confirmed by the product owner (2026-12-11) and implemented** in `captureEngine.ts` and the MongoDB capture service. All values remain configurable game rules; real-device GPS testing is still required before treating any threshold as production-ready.

## Confirmed capture rules
1. **Below the threshold: no capture.** The owner keeps the whole territory. The loop still claims the land that is not held by a territory that kept its overlap.
2. **Unowned land inside a valid loop is claimed.**
3. **Own territory is never an enemy.** Overlapping own territories are merged into one (oldest id kept, the others retired as `merged`); territories that merely touch stay separate.
4. **Several loops in one session** are applied one after another in route order (by `startPointIndex`), each against the state the previous one left. A duplicate or overlapping loop therefore only adds genuinely new area and cannot be counted twice.
5. **Threshold uses the enemy territory's area before the loop** (`overlap / enemyArea >= 0.5`, inclusive), never the loop's area. When met, only the intersection moves; the owner keeps the remainder. A tolerance of 1e-9 on the ratio absorbs floating-point error (a loop covering exactly half computes as 0.4999999...).
6. **`needs_verification` (and suspicious, invalid, incomplete) routes are ineligible** for automatic capture. They never touch the map and write nothing. A separate verification workflow is future work.
## Approved rules (config keys)
| Rule | Value | Config key |
|---|---|---|
| Takeover threshold | `intersection_area / enemy_territory_area >= 0.5` | `territory.takeoverMinOverlapFraction` |
| Partial overlap | Cut the captured portion from the enemy territory; owner keeps the remainder | (behaviour) |
| Walking minimums | 300 m route, 2,500 m² area | `activities.walking.*` |
| Running minimums | 300 m route, 2,500 m² area | `activities.running.*` |
| Cycling minimums | 500 m route, 5,000 m² area | `activities.cycling.*` |

## Authentication
The repository had no existing auth (it was empty), so the backend will verify JWTs with `JWT_SECRET` (min 32 chars, validated at startup). The user ID comes only from the verified token's `sub` claim. Any `userId` in a request body is ignored or rejected. **Limitation:** token issuance (login) is out of scope; tests mint tokens with the same secret.

## Mapbox
The mobile app reads `EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN` (public `pk.*` token only). No secret Mapbox token is needed to build: `@rnmapbox/maps` 10.x resolves its native SDK from Maven Central (verified against the installed plugin; an earlier note here claiming an `sk.*` download token was required was wrong). Any secret Mapbox credential must still never enter the repo or the app. `EXPO_PUBLIC_*` values are embedded in the app bundle, so the public token should be URL/scope-restricted in the Mapbox dashboard.

## Ambiguities and proposed resolutions

### A1. Threshold comparison and unit of evaluation
The threshold is evaluated **per enemy territory**, independently, using PostGIS geography area. **Inclusive** (`>= 50%`).
*Trade-off:* a fraction of the *enemy's* area means large territories need a large loop to take (hard to snipe) while small ones fall to a modest loop. This favours defenders with big holdings; it is what you specified, so I implemented it as written. A change would be a config/rule decision, not a bug.

### A2. What happens when overlap is below 50%?
Your rules define capture but not the below-threshold case. **Proposed:** below threshold, **nothing** is taken from that enemy territory (the overlap stays enemy-owned). The loop's remaining parts (unowned land, and any enemy territory that did meet 50%) are still claimed. (confirmed)

### A3. Is the cut the full intersection?
When the threshold is met, the captured portion is the **full intersection** of the loop and that territory (`ST_Difference(enemy, loop)` remains with the owner). Overlap < 50% of an enemy territory is not partially captured (see A2).

### A4. Unowned area inside the loop
Claimed by the player. (confirmed)

### A5. Overlap with the player's own territory
**Proposed:** the loop is merged (`ST_Union`) into the player's overlapping territory so the player never owns overlapping rows; ownership history records "expanded". Adjacent-but-not-overlapping own territories stay separate. (confirmed)

### A6. Which minimum applies: route or loop?
`minRouteDistanceM` is checked against the total validated route distance, `minEnclosedAreaM2` against the geodesic area of the generated loop polygon. This replaces my earlier separate `minLoopLengthM`, which you did not specify.

### A7. Multiple loops in one session
**Proposed:** each distinct closed region is evaluated in route order, and each must individually meet the area minimum; route distance is checked once for the session. (confirmed)

### A8. Fragments and geometry after a cut
A cut can produce a MultiPolygon, a polygon with holes, or tiny slivers. Remainders keep the owner and stay valid (`ST_IsValid`; `ST_MakeValid` only if recorded, ambiguous results rejected). Slivers under `territory.minFragmentAreaM2` (1 m²) are dropped and **recorded in history**. This is numerical robustness, not a gameplay mechanic. A territory fully captured (intersection = 100%) is closed in history, not hard-deleted.

### A9. Concurrency
Two simultaneous captures are serialized: the transaction takes an advisory lock, re-reads the latest territories inside the transaction, then recomputes ownership. Result order follows lock acquisition, not request time, so the outcome is deterministic *given* an order, but two near-simultaneous captures can legitimately produce different results depending on which commits first. The idempotency key makes retries return the original result. *Trade-off:* a single global lock is simple and correct but limits throughput. A per-region lock is a later optimisation once PostGIS is available to measure.

### A10. Activity types are interchangeable for ownership
A cyclist's loop can capture a walker's territory on equal terms. (confirmed)

## Evaluation order (final)
1. Validate route, then detect loop, then build and validate polygon, then check per-activity minimums.
2. In one transaction: lock, re-read overlapping territories, then for each enemy territory compute `ratio`. Capture if `ratio >= 0.5`.
3. Cut captured intersections from enemy territories; merge with own overlapping territory; claim the unowned remainder.
4. Write territory rows, history rows, and the capture event; store the result against the idempotency key.
5. The original route is stored separately and never modified.

## Test matrix for the capture engine (to be implemented in Phase 9)
Unowned claim; own-territory expansion; full capture (100%); capture at exactly 50%; just under 50% (49.9%); partial cut leaving a MultiPolygon; cut leaving a hole; multiple enemy territories (one above, one below threshold); adjacent (touching) territory; duplicate request with same key; two concurrent captures of one territory; transaction rollback on failure.
Geometry-only cases run now with Turf; transactional and concurrency cases need PostGIS (Docker not yet installed here).

---

# Decision Record: MongoDB replaces PostgreSQL/PostGIS (2026-12-11)

Requested by the product owner; supersedes the PostgreSQL/PostGIS choice in Plan.txt sections 2, 8 and 10. References above to PostGIS, `ST_*` functions, advisory locks, SQL migrations and GiST indexes now map as follows.

| Plan requirement | MongoDB approach |
|---|---|
| Geography column + GiST index | GeoJSON field + `2dsphere` index |
| `ST_Intersects` / `ST_Covers` | `$geoIntersects` / `$geoWithin` as a **candidate filter**, then exact check in Turf |
| `ST_Intersection/Difference/Union/IsValid/MakeValid/Area` | **Not available server-side.** Done in Node with Turf (and JSTS if Turf proves insufficient). Area is spherical-approximate (typically within ~0.5% of PostGIS geography), so the 50% rule can differ from PostGIS for borderline cases. |
| Transactions / serialization | Multi-document transactions on a **replica set** (required, even single-node). Concurrency: a per-region lock document updated inside the transaction (write conflict forces retry), plus re-reading territories inside the transaction. |
| Foreign keys / CHECK constraints | **Not enforced by the database.** Integrity is enforced in the service layer plus JSON-Schema validators and unique indexes. Weaker guarantee; covered by tests. |
| Idempotency records | Unique index on `{userId, key}` (verified by concurrent-insert test) |
| UUID PKs, UTC timestamps | Application-generated UUIDs; `Date` is UTC |
| Migrations | Versioned scripts that create collections, validators and indexes |

Consequences accepted: geometry logic moves into application code (more testable without a DB, but the app owns correctness); no relational integrity from the DB; borderline 50% outcomes depend on Turf's area formula.

---

## Area calculation: Turf versus PostGIS
All areas (loop, territory, overlap, the 50% ratio) come from `@turf/area`: a spherical-excess formula on a sphere of radius 6,378,137 m (the WGS84 equatorial radius). PostGIS `geography` area uses the WGS84 ellipsoid.

Consequences:
- A sphere with the *equatorial* radius slightly overstates area away from the equator. The relative difference is expected to be a fraction of one percent at mid-latitudes. This is an expectation from the formulas, **not measured here**: PostGIS is not part of the stack, so no side-by-side comparison was run.
- The ratio `overlap / enemyArea` divides two areas computed the same way, so most of the bias cancels. The threshold decision is much less sensitive than absolute areas. A capture within a fraction of a percent of exactly 50% could still decide differently from a PostGIS implementation.
- Area is deterministic: the same geometry always yields the same number, which is what the rules need. The absolute figure shown to players could be off by that small margin versus a survey or a PostGIS value.
- Clipping (intersection, difference, union) is planar in longitude/latitude, using `polygon-clipping`. At loop scale (< a few km) the planar approximation of great-circle edges is negligible. Very large or high-latitude territories would accumulate more error.

If exact ellipsoidal areas become a requirement, swap `polygonAreaM2` for a geodesic ellipsoid implementation (e.g. GeographicLib); nothing else depends on the formula.