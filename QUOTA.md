# RailGaadi — Durable Provider Quota Architecture

**Milestone:** Step 19.5 (`INFRA-3`, `BUG-6`, `BUG-5` follow-up)  
**Implementation:** [`src/lib/quota-store.ts`](./src/lib/quota-store.ts), [`src/lib/quota-upstash.ts`](./src/lib/quota-upstash.ts), [`src/lib/policy.ts`](./src/lib/policy.ts)

---

## 1. Selected Quota Backend & Official Doc Evaluation

### Candidate Evaluated: Single-Region Upstash Redis REST

Reviewed against official Upstash Redis specifications (`upstash.com/pricing/redis`, `docs/redis/features/restapi`, `consistency`, `durability`, `eviction`, `help/faq`):

- **Why HTTPS REST fits Serverless Next.js:** `UpstashRestQuotaStoreBackend` issues JSON command requests over HTTPS `POST` without holding persistent TCP sockets across ephemeral serverless invocations or Next.js Fluid Compute instances.
- **Atomic Script Support:** Supports Redis Lua (`EVAL` / `EVALSHA`) over REST, billed as **1 command** per `EVAL`.
- **Durability & Eviction:** Upstash persists writes to RAM and cloud block storage (e.g. EBS), surviving restarts. Eviction is **disabled by default (`noeviction`)**—when storage caps are exceeded, writes return an OOM error rather than silently evicting active quota/exhaustion keys.
- **Consistency, Replication & Inactivity Limitations (Critical Architecture Rules):**
  1. Upstash databases replicate writes asynchronously from a primary leader region to read replicas/backups (deprecated "strong consistency" flags do not apply; reads must hit the single-region primary directly rather than read replicas). **Authoritative RailGaadi deployment MUST use a single-region Upstash primary endpoint (`noeviction`)**.
  2. Free-tier Upstash databases (`500,000` commands/month free, `250 MB` storage, `10 GB` bandwidth, max `10,000 cmd/s`, `1` database per account) include **automatic archival after prolonged inactivity** (restorable only as a new database from backup).
  3. **Post-Restore / Failover Reconciliation Runbook:** Asynchronous replication or restoring a backup after failure can lag slightly behind pre-outage `INCRBY` counts. Before resuming production traffic after any restore or outage:
     - Keep live provider flags disabled (`0`) / `QUOTA_STORE_DEPLOYED_VERIFIED=0`.
     - Inspect authoritative vendor usage dashboards (RailRadar / OpenTopography / OpenWeather) and compute a conservative high-water baseline.
     - Re-initialize or bump the active period count via `initializeAccountingPeriod` / `rolloverAccountingPeriod` (or set `blockedUntil` conservatively until verified) before re-enabling `QUOTA_STORE_DEPLOYED_VERIFIED=1`.
     - Missing initialization keys (`period-uninitialized`) MUST fail closed in production rather than silently resetting an exhausted counter to `0`.

---

## 2. Atomic Reservation & Fail-Closed Lifecycle

All external provider clients (`RailRadar`, `OpenTopography`, `OpenWeather`, `Overpass`) pass through `reserveAuthoritativeProviderQuota()` **strictly before dispatching an external HTTP request**:

1. **Pre-Reservation Checks (`0` Upstash commands):** Validation errors, policy-disabled `503`/`403` routes, process-local cache hits (`BoundedTTLCache`, `WeatherCacheStore`), in-flight coalesced waiters, and known local process cooldowns exit cleanly **before touching Upstash**.
2. **Single-Command Atomic Lua (`UPSTASH_RESERVE_UPSTREAM_LUA`):**
   - Keys are scoped by non-secret SHA-256 provider account hash (`deriveProviderAccountScope` -> `acct:<provider>:<hash12>` or configured `*_ACCOUNT_ID`), aggregating quota across all instances sharing one API account.
   - Atomically evaluates in order:
     1. Provider-wide `blockedUntil` (`"INF"` indefinite lock or `epochMs > nowMs` -> `DENY:provider-blocked`)
     2. Period exhaustion marker (`exhaustedKey == "1"` -> `DENY:period-exhausted`)
     3. Explicit period bounds (`startsAtMs <= nowMs < endsAtMs` -> else `DENY:period-expired`)
     4. Optional entity cooldown (`cooldown-active`)
     5. Period initialization sentinel (`requireInitialized == 1` & missing -> `DENY:period-uninitialized`)
     6. Short-window burst cap (without mutating period counter if burst fails)
     7. Period budget check (`curPeriod + units <= periodLimit`) -> commits `INCRBY` (and sets `exhaustedKey="1"` upon hitting limit).
3. **Granular Per-Call Accounting & No Refunds:**
   - Weather batch loops reserve `1` unit per individual `/weather` or `/forecast` HTTP request.
   - Multi-cell OpenTopography profiles reserve `1` unit per individual DEM tile fetch (`fetchBoundedCop90Cell`).
   - Timed-out or HTTP `5xx` upstream dispatches **do not refund reserved quota**.
4. **Fail-Closed Error Guarantees (`QuotaStoreFailureError`, `retryable: false`):**
   - Missing/malformed URL (`validateUpstashRestEndpointUrl` rejects non-HTTPS, credentials, ports, query/hash, non-`.upstash.io`), missing/whitespace token, HTTP `401`/`403`, HTTP `429`, OOM/capacity error messages, malformed JSON/Lua tuples, corrupted key strings, and network aborts/timeouts (ambiguous reservation outcomes) all abort immediately without blind retries and **never dispatch the upstream provider call or fall back to process-local production tracking**.

---

## 3. Monthly / Accounting Period Rollover (`BUG-6`)

- **No Implicit Calendar-1st Reset for RailRadar:** When `RAILRADAR_PERIOD_START_ISO` / `RAILRADAR_PERIOD_END_ISO` are unconfigured, `resolveProviderAccountingPolicy("railradar")` assigns a conservative non-expiring period (`endsAtMs: Number.MAX_SAFE_INTEGER`) so unknown billing cycles preserve exhaustion across restarts instead of guessing midnight UTC on the 1st.
- **Explicit Atomic Rollover (`UPSTASH_ROLLOVER_PERIOD_LUA`):**
  - `validateNonOverlappingAccountingPeriods()` rejects missing, inverted, duplicate-ID, or overlapping schedules.
  - `scheduled-rollover` mode refuses rollover before `previousPeriod.endsAtMs`.
  - Checks `activePeriodKey == nextPeriod.periodId` first so concurrent rollover requests across multiple instances cannot reset counters twice (`rolledOver: true` once, `alreadyRolledOver: true` for races).
  - Writes prior-period closing counts into a separate audit hash (`railgaadi:quota:v1:<accountScope>:ledger`) distinct from active production counters.

---

## 4. Provider-Wide Restrictions & `Retry-After` (`BUG-5`)

- `parseRetryAfterHeaderMs()` (`src/lib/railradar/client.ts`) removes the previous 24-hour cap: valid numeric seconds (`> 86,400s`, e.g., `172,800s` / 30 days) and valid future HTTP-dates beyond 24 hours are preserved intact.
- Overflow-risk / unrepresentable deadlines (`nowMs + sec * 1000 > Number.MAX_SAFE_INTEGER` or beyond JS Date `8.64e15`) return `blocksIndefinitely: true` and persist `"INF"` in Upstash (`UPSTASH_RECORD_RESTRICTION_LUA`, monotonic `MAX`), conservatively pausing upstream dispatch cleanly without wrapping or skipping.
- Ordinary transient error backoff (`5,000 ms`) stays isolated on bounded per-key cooldown maps; provider-wide restrictions persist independently in `blockedUntilKey` and cannot be cleared by LRU eviction.

---

## 5. Store Command Cost Estimates & Usage Tiers

Based directly on implemented call paths (`0` commands on cache hits / invalid params / gated `503`/`403`):

| Operation | Upstash Commands (Cache Hit / Gated) | Upstash Commands (Uncached / Accounting) | Notes |
|---|---|---|---|
| **Train search** (`/api/trains/search`) | `0` | `1` (`EVAL` reserve; `+1` if 429 restriction) | Bounded local cache (`10 min`) + in-flight coalescing; denied reservations still cost `1` Redis `EVAL` |
| **Initial journey load** (`/journey/...`) | `0` | `1` (`EVAL` reserve; `+1` if 429 restriction) | Shared between SSR loader and API handler |
| **Manual refresh** (`refresh=1`) | `0` (in cooldown / gated) | `1` | Outside 30s cooldown & local cache bypasses |
| **Weather load** (current + `N` stations) | `0` | `1 + N` (typically `3–5`, capped) | Spatially cached `0.02°` grid (`10 min` current / `30 min` 3h forecast) |
| **Elevation generation** (`C` GeoTIFF cells) | `0` | `C` (`1` compact .. `<= 12` dense route max) | Static DEM cache (`24h` process TTL) |
| **Explore section load** (1 section) | `0` | `1` | Static section cache (`24h` process TTL) |
| **Period init / rollover / restriction** | `0` (in-memory gate) | `1` (`EVAL`) per event | Rare admin lifecycle ops (`initializeAccountingPeriod`, `rolloverAccountingPeriod`, `recordProviderRestriction`) |

**Upstash Pricing & Plan Boundaries (verified `2026-11-30` against `upstash.com/pricing/redis`):**
- **Free Plan (`$0/mo`):** Includes `500,000` commands/month, `250 MB` data, `10 GB` bandwidth (`1` database per account).
- **Pay-As-You-Go (`PAYG`):** **The `500,000` monthly free command allowance belongs ONLY to the Free tier database plan and does NOT carry over to PAYG databases.** PAYG databases bill **`$0.20` per `100,000` commands from command #1** (plus `$0.25/GB` monthly storage after the first `1 GB` free, `200 GB` free monthly bandwidth then `$0.03/GB`), with configurable monthly budget rate-limit caps.

**Illustrative Monthly Command Estimates (assuming ~70% effective per-instance warm cache hit ratio across popular trains, excluding browser-direct MapTiler tile loads):**
- **Low traffic (`100` daily journeys + ~20% companion opt-ins):** ~`9,000–18,000` Upstash commands/month (**< 4%** of Free tier `500k` cap -> **`$0`**; on PAYG -> **`~$0.02–$0.04/month`**).
- **Moderate traffic (`2,000` daily journeys):** ~`180,000–350,000` Upstash commands/month (fits inside a Free tier database `500k` cap; on PAYG -> **`~$0.36–$0.70/month`**).
- **Higher traffic (`10,000` daily journeys):** ~`0.9M–1.6M` Upstash commands/month (requires PAYG -> **`~$1.80–$3.20/month`** at `$0.20 / 100k` commands from command #1, protected by configurable Upstash monthly spending cap).
- **Important boundaries:**
  1. Keys in production require explicit non-secret `*_ACCOUNT_ID` env vars (`hasStableProviderAccountScope` / `deriveProviderAccountScope`) so API key rotation never splits or resets active quota namespaces.
  2. Client-side MapTiler vector tile/style requests go directly from user browsers to `api.maptiler.com` and are **NOT metered by Redis**; MapTiler requires separate dashboard key origin restrictions and plan caps.

---

## 6. Verification & Remaining Cloud Setup

- **Four-Stage Readiness Distinction:**
  1. **Adapter implemented:** `UpstashRestQuotaStoreBackend` implemented cleanly in `src/lib/quota-upstash.ts`.
  2. **Adapter locally tested:** Verified via 4 comprehensive Step 19.5 test suites in [`tests/railradar.test.mjs`](./tests/railradar.test.mjs) against an in-memory deterministic single-thread Upstash REST harness (`LOCAL_REDIS_ENGINE=none`, external DB calls = `0`).
  3. **Actual deployed store verified (`QUOTA_STORE_DEPLOYED_VERIFIED=1`):** **Pending** live single-region Upstash provisioning, Lua execution verification, failover/timeout check, and initial `initializeAccountingPeriod` seeding.
  4. **Provider production activation authorized:** **Blocked** (`INFRA-3` remains **Partially Resolved**; `LIC-1`..`LIC-4`, `SEC-2`, `SEC-3`, `SEC-4`, `BUG-7` remain gated).
