# RailGaadi Design System

A minimal, high-clarity interface system inspired by Apple Maps, Linear, Arc, and Stripe. Built on a crisp white canvas with restrained neutral surfaces, clean system typography, subtle borders, and a `#1D4ED8` primary accent.

---

## 1. Semantic Color Tokens

Color tokens are defined in `src/app/globals.css` inside Tailwind CSS v4 `@theme` so every token is available both as a CSS variable (`var(--color-*)`) and a Tailwind utility (`bg-canvas`, `text-ink`, `border-line-subtle`, `bg-accent`).

### Surfaces

| Token | Value | Utility | Usage |
| --- | --- | --- | --- |
| `--color-canvas` | `#ffffff` | `bg-canvas` | Primary page canvas |
| `--color-surface` | `#ffffff` | `bg-surface` | Search bar and primary surfaces |
| `--color-subtle` | `#f8fafc` | `bg-subtle` | Empty-state containers and keycap backgrounds |
| `--color-muted` | `#f1f5f9` | `bg-muted` | Hover backgrounds for secondary controls |

### Ink (Typography & Icons)

| Token | Value | Contrast on `#ffffff` | Usage |
| --- | --- | --- | --- |
| `--color-ink` | `#0f172a` | `17.85:1` | Headings, wordmark, active input values |
| `--color-ink-secondary` | `#475569` | `7.58:1` | Supporting descriptions, empty-state copy |
| `--color-ink-muted` | `#526075` | `6.14:1` | Metadata labels, footer copy, secondary icons |
| `--color-ink-placeholder` | `#64748b` | `4.76:1` | Input placeholder text and resting search icon |

### Borders

| Token | Value | Usage |
| --- | --- | --- |
| `--color-line-subtle` | `#e2e8f0` | Header/footer hairlines, section dividers, empty states |
| `--color-line` | `#cbd5e1` | Resting search container and control borders |
| `--color-line-strong` | `#94a3b8` | Hovered control borders |

### Accent & Interactive Focus

| Token | Value | Usage |
| --- | --- | --- |
| `--color-accent` | `#1d4ed8` | Primary actions, active navigation, focus border, brand mark (`6.70:1` vs white) |
| `--color-accent-hover` | `#1e40af` | Hover state for primary interactive elements (`8.72:1` vs white) |
| `--color-accent-subtle` | `#eff6ff` | Active navigation pill background |
| `--color-accent-border` | `#bfdbfe` | Subtle blue border for informational feedback |

### Feedback

| Token | Value | Usage |
| --- | --- | --- |
| `--color-info-bg` / `-text` / `-border` | `#eff6ff` / `#1e40af` / `#bfdbfe` | Inline notices, predicted/estimated states |
| `--color-success-bg` / `-text` / `-border` | `#f0fdf4` / `#166534` / `#bbf7d0` | On-time, completed, and live-observed telemetry |
| `--color-warning-bg` / `-text` / `-border` | `#fffbeb` / `#92400e` / `#fde68a` | Delays, stale observations, and rescheduled notices |
| `--color-danger-bg` / `-text` / `-border` | `#fef2f2` / `#991b1b` / `#fecaca` | Cancelled trains and skipped stops |

---

## 2. Typography Scale

Uses native platform sans-serif and monospace stacks to match OS rendering quality without external font fetch overhead.

- `--font-sans`: `-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`
- `--font-mono`: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace`

| Role | Size | Line Height | Tracking | Weight |
| --- | --- | --- | --- | --- |
| Page heading (`h1`) | `1.625rem` (`26px`) -> `2.125rem` (`34px`) | `1.2` | `-0.025em` | `600` |
| Section heading (`h2`) | `0.9375rem` (`15px`) | `1.4` | `-0.01em` | `600` |
| Supporting lead | `0.9375rem`–`1rem` (`15px–16px`) | `1.6` | `0` | `400` |
| Body / Empty state | `0.875rem` (`14px`) | `1.55` | `0` | `400` |
| Control / Nav label | `0.8125rem`–`0.875rem` (`13px–14px`) | `1.4` | `0` | `500` |
| Caption / Disclaimer | `0.75rem` (`12px`) | `1.5` | `0` | `400` |

**Numeric rule:** Train numbers and keyboard hints apply `tabular-nums` (`font-variant-numeric: tabular-nums`).

---

## 3. Spacing Scale

Based on a `4px` (`0.25rem`) grid inside a focused reading container.

| Token | Value | Usage |
| --- | --- | --- |
| `--container-max` | `56rem` (`896px`) | Max width for header, main content, and footer |
| `--space-page-x` | `1rem` (`16px`) / `1.5rem` (`24px` `>= 640px`) | Horizontal viewport gutter |
| `--space-section-y` | `2.5rem` (`40px`) / `3.5rem` (`56px` `>= 640px`) | Vertical spacing for main layout |
| `--space-stack-sm` | `0.5rem` (`8px`) | Tight vertical element spacing |
| `--space-stack-md` | `1rem` (`16px`) | Standard stack gap inside panels |
| `--space-stack-lg` | `1.5rem` (`24px`) | Grid column/row gap between sections |

---

## 4. Border Radii

| Token | Value | Usage |
| --- | --- | --- |
| `--radius-control` | `0.5rem` (`8px`) | Navigation links, submit button, icon frames |
| `--radius-input` | `0.75rem` (`12px`) | Primary search field wrapper |
| `--radius-panel` | `0.875rem` (`14px`) | Empty-state panels and inline notices |
| `--radius-pill` | `9999px` | Compact status pills |

---

## 5. Shadows

Hierarchy relies primarily on `1px` borders with minimal low-contrast elevation.

| Token | Value | Usage |
| --- | --- | --- |
| `--shadow-control` | `0 1px 2px 0 rgba(15, 23, 42, 0.04)` | Resting search container |
| `--shadow-elevated` | `0 4px 12px -2px rgba(15, 23, 42, 0.06), 0 1px 3px 0 rgba(15, 23, 42, 0.04)` | Focused search container |
| `--shadow-focus` | `0 0 0 3px rgba(29, 78, 216, 0.16)` | Input focus-within ring |

---

## 6. Component Styles

- **Header (`SiteHeader`):** Solid white `56px` (`h-14`) on mobile and `64px` (`h-16`) on `>= 640px`, `1px` `--color-line-subtle` bottom border, `RailGaadi` emblem + wordmark on the left, `Home` (`/`) and `Saved trains` (`/saved`) navigation links with accurate `aria-current="page"` state across `/`, `/saved`, and `/journey/...`.
- **Search Input (`TrainSearch`):** Elevated white bar (`rounded-input`, `shadow-control`), left search icon, `min-w-0 flex-1` input field, conditional clear (`X`) button, `/` keycap hint on `>= 640px`, and `#1D4ED8` primary submit button. Search result rows include a sibling accessible bookmark toggle button (`Bookmark`) with polite save/remove feedback and one-click Undo.
- **Saved & Recent Train Rows (`SavedTrainRow`, `EmptyState`):** Compact bordered panels (`rounded-panel`, `--color-surface`, `divide-y divide-line-subtle`) displaying train number (`tabular-nums`), train name, route endpoints, and recent-opened timestamp. Clicking any row opens an inline IST Origin Departure Date confirmation panel before navigating (`prefetch={false}` / router navigation only). Empty states use compact `--color-subtle` containers (`EmptyState` or inline cards) without placeholder "upcoming" copy.
- **Footer (`SiteFooter`):** `1px` top border, minimal branding, and independent railway tracking service disclaimer.

---

## 7. Responsive Breakpoints

| Breakpoint | Width | Layout Behavior |
| --- | --- | --- |
| Mobile (default) | `< 640px` (verified at `390px`) | `16px` horizontal gutter, `56px` header, single-column stacked lower sections |
| Tablet (`sm` / `md`) | `640px – 1023px` (verified at `768px`) | `24px` gutter, `64px` header, `/` shortcut visible, two-column grid starting at `768px` (`md:`) |
| Desktop (`lg`+) | `>= 1024px` (verified at `1440px`) | Centered `896px` container with generous surrounding whitespace and two-column lower grid |

---

## 8. Animation Guidelines

- **CSS-only transitions:** `150ms cubic-bezier(0.2, 0, 0, 1)` on `border-color`, `box-shadow`, `background-color`, `color`, and `opacity`.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` forces `scroll-behavior: auto` and reduces transition/animation durations to `0.01ms`.

---

## 9. Accessibility Requirements

- **Semantic landmarks:** `<header>`, `<nav aria-label="Primary">`, `<main>`, `<section aria-labelledby>`, and `<footer>`.
- **Search accessibility:** `<form role="search">`, `<label htmlFor="train-search">`, `aria-describedby` helper linkage, `Escape` to clear, `/` to focus, and `aria-live="polite"` feedback.
- **Focus visibility:** Explicit `2px` `#1D4ED8` outline on `:focus-visible` for links/buttons and `--shadow-focus` on the search container.
- **Contrast & targets:** Minimum `4.5:1` text contrast across all surfaces and `>= 44×44 px` mobile interactive touch targets (`< 640px`, matching Step 19.4 ergonomics).


## 10. Journey Dashboard & Immersive Dark Railway Map

### Wide Dashboard Container & Contrast Split

- **Wide journey container token:** `--journey-container-max: 85rem` (`1360px`), preserving `--container-max` (`56rem` / `896px`) for homepage search while giving the journey workspace an asymmetric two-column desktop split (`360–420px` summary column beside the interactive map canvas).
- **Light shell + refined dark navy basemap:** The white application chrome frames a `#08111E` MapLibre container powered by MapTiler **`dataviz-v4-dark`**, refined via `applyDarkNavyBasemapTheme()` with restrained Apple Maps-inspired navy-charcoal tones:
  - Land: `#111824` (subtle residential `#141D2B`, landcover `#121E28`)
  - Water & rivers: `#08111E` ocean/lakes (`#050B14` shadow) & `#0B192B` rivers
  - Roads & background railways: subdued `#1D2A3C` roads & `#192436` basemap rail tracks so the active journey route remains dominant
  - Boundaries & labels: `#36465C` country/disputed borders (original dashed geometry preserved), `#233146` state boundaries, `#9FB0C7` city labels (`#0A1019` halo), and `#3F5B7D` water labels.

### Map Corridor, Progressive Stations & Locomotive Marker Palette

| Element | Hex / Style | Semantics |
| --- | --- | --- |
| Map container surface | `#08111E` | Loading / WebGL fallback canvas matching refined navy basemap |
| Completed route casing + stroke | `#091322` casing (`5.2–8.2px`) + `#3B82F6` (`3.2–5.1px`) + soft `#2563EB` (`0.14` opacity) | Dominant vivid blue stroke along covered railway track |
| Remaining route casing + stroke | `#0A1422` casing + `#7E90A8` dashed `[2.4, 2.2]` (`#F87171` for cancelled) | Subdued dashed upcoming track segment |
| Diversion overlay | `#0A1422` casing + `#F59E0B` dashed `[3, 1.5]` | Date-specific diversion path when supplied by provider |
| Schematic connector | `#60A5FA` / `#7E90A8` dotted `[1, 2.4]` | Station-to-station fallback only; always paired with explicit warning pill |
| Train marker (provider-reported, recent) | `#2563EB` streamline locomotive SVG + `#FFFFFF` border + subtle CSS pulse ring (`prefers-reduced-motion` compliant) | Oriented along reliable bearing (or upright front-cab icon when bearing is null) |
| Train marker (estimated) | `#0369A1` core + dashed `#7DD3FC` outer collar, zero pulse | Interpolated along-track / simulated position |
| Train marker (last-reported / stale / arrived) | `#B45309` (amber) / `#0F766E` (teal), zero pulse | Motion paused, explicitly labeled `Last reported position` or `Arrived` |

### Progressive Station Visibility & Collision Handling

- **Overview (`zoom < 6.2`):** Displays Origin, Destination, Current/Last Reported station, and Next Scheduled Halt (`stationName (CODE)`).
- **Medium zoom (`6.2 <= zoom < 8.4`):** Reveals all scheduled passenger halts (`CODE` up to `7.4`, full `stationName` above `7.4`).
- **High zoom (`>= 8.4`) or `"Show all stations"` toggle (`Layers` control):** Reveals intermediate non-halt stations without mutating timeline/journey data.
- **Label collision strategy:** `text-allow-overlap: false`, `text-padding: 6`, `text-variable-anchor` multi-direction fallback, and `symbol-sort-key` hierarchy (`origin/destination -> current -> next halt -> halts -> non-halts`) prevent overlap on dense terminals (`RKMP`/`BPL`, `NZM`/`NDLS`).

### Camera Isolation & Framing Rules

- Persisted `sessionStorage` camera state is strictly isolated per context (`::dashboard` vs `::fullscreen`) so fullscreen zoom never leaks back onto the shorter embedded map (`h-[440px] sm:h-[460px] lg:h-[620px]`).
- `resolveCompatibleCameraState()` re-fits unadjusted overviews when container sizes change materially and scales intentional user zoom logarithmically (`userAdjusted === true`) to prevent clipping across viewports.
- `Expand` passes URL camera coordinates only when the user intentionally zoomed/panned or enabled Follow mode; `Fit entire route` resets `userAdjusted` cleanly.

### Telemetry Provenance, Freshness Tiers & Mobile Fullscreen HUD

- Lifecycle run state (`Running`, `Completed`, `Scheduled`, `Cancelled`) and telemetry provenance (`Real-time provider feed`, `Estimated schedule feed`, `Schedule baseline`, or `Demo fixture`) are displayed separately. Demo fixtures never render live provider feed badges, and positions explicitly distinguish `Reported train position` / `Reported position`, `Estimated position`, and `Last reported position` without claiming unverified sub-meter GPS accuracy. Stale observations driving upcoming predicted ETAs display an explicit `Est. (stale obs.)` indicator.
- **Freshness thresholds (when `status === "running"`):** Recent `0–120s` (eligible for smooth interpolation & subtle pulse), Stale `>120s–600s` (frozen), Outdated `>600s` (frozen), Unknown (frozen).
- **Mobile Fullscreen HUD (`/journey/[number]/[date]/map`):** Compact single primary row (`44×44px` `Back` & `Summary` touch targets + concise identity + delay/freshness subline) keeping header height restrained, paired with `44×44px` map controls, direct `Companion Weather` & `Companion Explore` links inside the Summary drawer (`buildDashboardJourneyHref`), and `>= 14px` vertical separation clear of bottom-right MapTiler attribution.

---

## 11. Local Browser Storage, Saved Trains & Recent History

- **Versioned Storage Keys (`SCHEMA_VERSION = 1`):**
  - Default user scope: `railgaadi:saved:favourites:v1` (max `50` trains) and `railgaadi:saved:recents:v1` (max `10` trains).
  - Isolated demo scope: `railgaadi:demo:favourites:v1` and `railgaadi:demo:recents:v1` — ensures `?demo=` journeys never contaminate user Saved trains.
- **Data Minimization:** Persists only normalized train identity and route metadata (`number` preserved strictly as string for leading-zero trains, `name`, `originCode/Name`, `destinationCode/Name`, `runDays`, and `savedAt` / `lastDepartureDate` / `lastOpenedAt`). Never stores live telemetry, full upstream responses, railway geometry, or credentials.
- **Synchronization & Resilience:** Hydrates via `useSyncExternalStore` with an immutable server snapshot, synchronizes across browser tabs via `storage` events, degrades gracefully to in-memory storage when `localStorage` is unavailable or quota-limited, and validates JSON strictly against schema version mismatches.
- **Interaction & Quota Safety:**
  - Recent searches record strictly after a journey page successfully loads (`JourneyDashboard` / `FullscreenMapView`), never on raw keystrokes or failed queries.
  - `/saved` manages all favourites (`0–50`) and recent searches (`0–10`) with individual removal, 6-second Undo on favourite removal, and inline two-step `Clear history` confirmation.
  - Clicking any saved or recent train opens an inline IST Origin Departure Date picker before navigating so old historical run dates are never silently assumed current, while disabling upstream-triggering link prefetches.

---

## 12. Journey Section Navigation & Analytics

- **Accessible Section Navigation (`Overview | Timeline | Insights`):**
  - Implemented in `JourneyDashboard` via `role="tablist"` with keyboard `ArrowLeft`/`ArrowRight`/`Home`/`End` traversal and `#overview` / `#timeline` / `#insights` hash synchronization (`window.history.replaceState`), never triggering Next.js router refetches.
  - `Overview` stays mounted via CSS (`hidden` when inactive) so WebGL state, map camera zoom/center, Follow mode, `showAllStations`, and `selectedStationKey` never reset. `Timeline`, `Insights`, and `Companion` tabpanels code-split lazily via `next/dynamic` on first visit and remain mounted cleanly via `hidden` thereafter, while `@/lib/discovery/geometry` loads only when Explore is used.
  - When `Timeline`, `Insights`, or `Companion` is active, a compact persistent identity & tracking strip keeps train number, name, corridor, current delay, completion percentage, and one-click map shortcuts visible without duplicating full dashboard panels.
- **KPI Hierarchy & Route Summary (`src/lib/analytics/journey-analytics.ts`, `JourneyInsights`):**
  - Top row prioritizes 4 primary indicators (`Journey completion`, `Reported delay`, `Remaining est. time` / `Remaining route time: Completed`, `Passenger halts`), followed by the signed delay chart and a compact secondary breakdown grid (`Scheduled duration`, `Elapsed duration`, `Final observed / Est. destination delay`, `Peak observed delay`, `Largest delay buildup`, `Largest delay recovery`, `Avg speed (incl. stops)`).
  - Distinguishes valid `0 km` covered/remaining (`0%` / `100%`) from `null`/`<= 0` invalid total distances, never forces cancelled or diverted journeys to `100%`, distinguishes `"Insufficient observations"` (0 adjacent observed arrival pairs) from `"None"`, formats recovery as `X min recovered`, and computes average speed strictly from compatible timetable `distanceKm` intervals: preferring observed stop intervals (`observed` / `partial-observed`) or permitting a corroborated `estimated` live-position calculation only when freshness is `recent`, non-diverted, and bracketed by valid timetable `distanceKm` halts (returning `unavailable` otherwise).
- **Responsive Signed Delay Chart (`JourneyDelayChart`):**
  - Lightweight custom SVG plot calibrated 1:1 to rendered container width via `ResizeObserver` (`~236px` height on mobile so labels maintain >= `11–12` CSS px, thinning X-axis station ticks at `320px`/`390px` vs desktop).
  - Visual encoding: solid `#1D4ED8` strokes for measured **observed** segments, dashed `#0284C7` strokes for **estimated** segments, square markers for departure events vs circle markers for arrival events, and genuine segment gaps for missing observations (placing missing-report indicators strictly below the plot baseline so the `0m` line represents real on-time observations only).
  - Includes an interactive crosshair + compact SVG readout pill, accessible docked station tooltip with `Prev`/`Next` controls, and a `Chart` / `Table` view toggle (`<table>` alternative).

## 13. Terrain Elevation Profile & Map Sample Pin

- **Explicit Opt-In & Zero Extra RailRadar Fetches:**
  - Located inside the **Insights** tab (`JourneyElevationSection`), never fetched automatically on dashboard load.
  - Clicking **Generate elevation profile** calls `GET /api/trains/[number]/elevation?date=...` (or `?demo=...` in demo mode), which reuses only already-cached RailRadar railway geometry (`409 JOURNEY_GEOMETRY_EXPIRED` if expired/absent without triggering any upstream RailRadar request).
- **Elevation Area Chart (`JourneyElevationChart`):**
  - Lightweight custom SVG profile calibrated 1:1 via `ResizeObserver` (`~236px` height on mobile, `>= 11–12` CSS px labels, thinned distance X-axis ticks on compact viewports).
  - Visual encoding: solid `#1D4ED8` area/stroke for covered route terrain, muted `#64748B` stroke for remaining route terrain, genuine broken SVG runs across `null` (`NoData`) gaps with amber `#D97706` markers placed strictly below the `0m` / chart baseline so missing terrain never renders as sea level (`0m`), amber peak (`Max`) and slate valley (`Min`) callouts (omitted when valid sample coverage is `< 50%`), and a slate/blue live/last-reported train position marker when chainage is known.
  - Includes keyboard navigation (`ArrowLeft`/`ArrowRight`), accessible `Prev`/`Next` buttons (`44×44px` on mobile), `Chart` / `Table` view toggle (`<table>`), and verbatim terrain caveat: `"Sampled terrain elevation along the railway route. Actual track elevation may differ, particularly at bridges and tunnels."`
- **Map Sample Pin Handoff:**
  - Clicking **Inspect on map** switches cleanly to **Overview** while preserving existing dashboard scroll/telemetry state, pins a distinct emerald-green **Terrain sample pin** (`#10B981`, labeled separately from the train marker) at the sampled coordinate, smoothly eases the MapLibre camera (`easeTo` + `resize()` in `rAF`) without destroying user map zoom control, and shows a compact floating card (`Elevation m`, `Chainage km`, `Clear pin`).

---

## 14. Weather Companion & Map Weather Layer

- **Fourth Navigation Tab (`Companion`, `#companion`):**
  - Extends `JourneyDashboard` tabs to `Overview | Timeline | Insights | Companion` using CSS `hidden` state preservation so map WebGL context, camera zoom/center, Follow mode, and route overlays persist across switches with zero RailRadar refetches.
  - Strictly opt-in (`Load journey weather` button calling `GET /api/trains/[number]/weather?date=...`), preventing background upstream hits on page load.
- **Companion UI Hierarchy (`JourneyCompanionSection`):**
  - Follows the crisp white design system (`rounded-panel`, `border-line-subtle`, `#1D4ED8` accent, `tabular-nums`) without heavy weather gradients or decorative bloat.
  - **Hero Cards:** Side-by-side **Current Location Weather** (temp, condition icon, feels like, humidity, wind `km/h`, visibility, pressure, rainfall/clouds, provenance & freshness) and **Destination Arrival Outlook** (`Est.` vs `Sched.` IST arrival timestamp + explicit matched 3-hour slot + offset).
  - **Precipitation Outlook Chart:** Horizontal PoP (`%`) bar distribution across sampled upcoming halts (`0–100%`), explicitly distinguishing valid `0%` baselines from hatched `Unavailable` (`null`) PoP fields and discrete 3h window rainfall (`mm / 3h`), paired with deterministic non-severe-alert **Weather Highlights**.
  - **Station Forecasts (`<= 6` initial + individual extra station check):** Expandable mobile-friendly rows (`>= 44×44 px` touch targets) surfacing secondary metrics and one-click `Show on map` handoff, plus mandatory visible **Weather data provided by OpenWeather** (`https://openweathermap.org/`) attribution.
- **Optional Map Weather Layer (`JourneyMap`):**
  - Disabled by default (`CloudSun` toggle button in map controls rail, `44×44 px` on mobile).
  - Renders compact slate/sky pill markers (`temp°` + condition glyph) strictly differentiated from the blue locomotive pin and emerald terrain pin only for already-loaded weather locations, reusing marker DOM nodes cleanly across clicks and opening a non-modal `role="region"` (`tabIndex={-1}`, `Escape` dismissal returning focus to the map canvas) detail panel with IST matched slot / observation timestamps and OpenWeather attribution—with zero upstream requests on toggle or inspection.

---

## 15. Geographical Discovery ("Explore") & Map Explore Layer

- **Companion Sub-Navigation (`Weather | Explore`, `#companion` / `#explore`):**
  - Hosted cleanly inside **Companion** alongside **Weather** (`role="tablist"`) so the top navigation remains four tabs without header clutter.
  - Strictly user-triggered via **Discover along route** (`GET /api/trains/[number]/discovery?date=...`). Neither telemetry refreshes nor changing the route section selector triggers background Overpass requests; uncached section switches reveal an explicit **Load selected section** action.
- **Section-Scoped Explore Workspace (`JourneyExploreSection`, `OpenStreetMapAttribution`):**
  - Default section prioritizes **Near train** -> **Next halt** -> **Destination** (`Explored section: startKm–endKm km` matching returned section features cleanly with out-of-section filtering).
  - Passenger-friendly copy throughout (`Distance along route`, `Explored section`, `Crosses the mapped railway line`, `Along the railway corridor`, `Near the railway corridor`, `Nearby railway infrastructure`, omitting absent `districtName === null` pills rather than showing `District: Unavailable`), paginated grid cards (`6/page`), accessible pill filters (`All | Nature | Landmarks | Railway | Cities` with `>= 44×44 px` mobile targets), explicit **`Simulated OSM fixture`** badges & **`Simulated fixture ID`** notices on demo scenarios, and mandatory **© OpenStreetMap contributors** (`https://www.openstreetmap.org/copyright`) attribution clearly separated from RailRadar data.
- **Optional Map Explore Layer & Marker Hierarchy (`JourneyMap`):**
  - Disabled by default behind a right-rail **Landmark** toggle (`44×44 px` mobile, compact `32×32 px` desktop clear of bottom-right attribution).
  - Renders MapLibre compact clusters (`zoom < 8.2`), category-colored dots, and pure Canvas 2D category icons (`discovery-icons`, `minzoom: 8.2`, `icon-allow-overlap: false`) beneath a prioritized `z-index: 35` locomotive marker (plus `z-index: 25` selected weather pin, `z-index: 20` terrain sample pin, `z-index: 12` default weather pin, and `z-index: 5` offline station badges) so train position stays prominent even when Weather and Explore layers are active simultaneously.
  - Feature inspection panels use non-modal `role="region"` (`tabIndex={-1}`, `Escape` dismissal returning focus to the map canvas), display category metadata, relation pill, `Distance along route`, nearest station, honest district values, simulated vs live attribution cleanly, and zero extra upstream calls.

---

## 16. Final UI/UX, Accessibility & Offline Dev Map Polish

- **Offline Dev Map Style (`public/dev-offline-map-style.json`):**
  - Omits placeholder glyph PBF fonts so MapLibre renders corridor geometry reliably offline (`isOfflineDevMapStyleUrl()` skips glyph-dependent `symbol` text layers, renders DOM endpoint/station code badges for Origin, Current/Last Reported, Next Halt, and Destination, and displays an explicit `"Offline demo map — route geometry only"` badge).
- **Interactive Map Arbitration, Failure Classification & Compact Action Chips (`JourneyMap`, `popup-state.ts`, `config.ts`):**
  - Single prioritized `map.on("click")` handler (`resolvePriorityMapFeatureClick`) prevents simultaneous overlapping feature opens; `resolveActiveMapPopupKind()` keeps active non-modal `role="region"` inspection cards focused cleanly (`Escape` returns focus to the map canvas).
  - `classifyMapResourceFailure()` distinguishes `401`, `403`, `429`, `network`, `invalid-style`, and non-blocking `tile-error` states (preserving active corridor overlays with an amber warning banner when only basemap tiles fail, and suppressing spurious Retry actions on non-retryable auth/config failures).
  - Unloaded bottom-left Weather/Explore action chips adapt cleanly down to `320px` inside `right-[4.25rem]` (`min-h-11` `Load` + `h-11 w-11` dismiss `[X]`) without overlapping right-rail controls (`h-[440px] sm:h-[460px] lg:h-[620px]`, `max-h-[calc(100%-3.5rem)] overflow-y-auto`, `44×44 px` mobile controls with `shrink-0`).
- **Elevation Chart Legend & Station Anchors (`JourneyElevationChart`, `src/lib/elevation/profile.ts`):**
  - `getElevationLegendItems()` renders all plotted series symbols (`Covered route`, `Remaining route` / `Route terrain`, `Missing terrain data` when partial, `Highest terrain sample`, `Lowest terrain sample`, the active **`Reported train position`** / `Estimated train position` / `Last reported train` / `Train arrived` marker, and `Station anchors`) matching rendered chart colors and dash/shape cues.
  - `selectVisibleElevationStationAnchors()` places spaced interactive station ticks (`padBottom = 56`, floor labels spaced from `Missing` gap markers) paired with quick `Station terrain refs` buttons and a dedicated `Stations (N)` table sub-view.
- **Accessible Navigation & 44×44 px Mobile Hit Targets (`src/lib/a11y/tabs.ts`):**
  - Shared roving-tabindex horizontal tab helper (`ArrowLeft`/`ArrowRight`/`Home`/`End`) powers Journey Dashboard main tabs, Companion sub-tabs, Timeline filters, Delay chart/table switch, and Elevation chart/table switch.
  - Mobile touch targets (`< 640px`) consistently meet `>= 44×44 px` across dashboard action buttons, Timeline `Focus map`, Delay & Elevation `Prev`/`Next`, date selector quick-picks/`Go`, and saved-train remove actions (`SavedTrainRow`, `FavouriteTrainButton`), while wrapping long train titles instead of truncating and hiding `/ MAX` capacity counters until nearing storage limits.
  - **Fullscreen Companion Handoff (`FullscreenMapView`, `buildDashboardJourneyHref`):** Summary drawer links directly to `Companion Weather` and `Companion Explore` dashboard sections with zero extra upstream provider requests.
  - **Passenger Copy Terminology (`COPY-1`):** Replaced internal/technical phrasing with plain passenger copy (`"Reported train position"` / `"Reported position"`, `"Observation time unavailable"`, `"Scheduled halt timings are not available for this train run."`, `"Remaining route time: Completed"`, `"Est. (stale obs.)"`, `"terrain data downloads"`, and clean OpenStreetMap ODbL footer attribution).


