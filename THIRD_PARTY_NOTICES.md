# Third-Party Notices and Software Attribution

## RailGaadi Source Notice

RailGaadi's original application source code in this repository is private/proprietary (`"private": true` in `package.json`, no open-source license granted without explicit permission from the repository owner).

Third-party libraries bundled or depended upon by this project remain governed by their respective open-source licenses summarized below.

---

## Bundled MapLibre Worker Provenance & Notice

- **File:** `public/maplibre/maplibre-gl-worker.js` (`550,706` bytes)
- **Origin:** Copied verbatim from installed `maplibre-gl@6.19.0` (`node_modules/maplibre-gl/dist/maplibre-gl-csp-worker.js`) for strict CSP & self-hosted Web Worker compatibility (`worker-src 'self' blob:`).
- **License:** **BSD-3-Clause**

```text
Copyright (c) 2023, MapLibre contributors

All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright notice,
      this list of conditions and the following disclaimer in the documentation
      and/or other materials provided with the distribution.
    * Neither the name of MapLibre nor the names of its contributors may be
      used to endorse or promote products derived from this software without
      specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## Direct Dependencies (`package.json`)

| Package | Version | License |
|---|---|---|
| `next` | `16.4.6` | `MIT` |
| `react` | `19.3.0` | `MIT` |
| `react-dom` | `19.3.0` | `MIT` |
| `@turf/along`, `@turf/bbox`, `@turf/bearing`, `@turf/distance`, `@turf/helpers`, `@turf/length`, `@turf/line-slice`, `@turf/nearest-point-on-line` | `7.4.0` | `MIT` |
| `geotiff` | `3.0.5` | `MIT` |
| `lucide-react` | `1.79.0` | `ISC` |
| `maplibre-gl` | `6.19.0` | `BSD-3-Clause` |
| `tailwindcss` / `@tailwindcss/turbopack` | `4.3.3` | `MIT` |
| `typescript` | `5.9.3` | `Apache-2.0` |
| `eslint` / `eslint-config-next` | `9.39.5` / `16.4.6` | `MIT` |

## Notable Transitive Dependencies (`package-lock.json`)

- `@img/sharp-libvips-*` & `@img/sharp-win32-*` (optional Next.js image optimization native bindings): `LGPL-3.0-or-later` / `Apache-2.0 AND LGPL-3.0-or-later AND MIT`
- `@maplibre/mlt@1.3.0`: `(MIT OR Apache-2.0)`
- `pako@2.2.0`: `(MIT AND Zlib)`
- `zstddec@0.2.0`: `MIT AND BSD-3-Clause`
- `argparse@2.0.1`: `Python-2.0`

## External Service & Data Policies (When Enabled Live — Inactive in Portfolio Mode)

In **`portfolio` mode**, all map terrain/elevation curves, weather profiles, and corridor discovery waypoints are deterministic synthetic fixtures (`0` external requests to external providers). If external providers are later approved and enabled in production:
- **OpenStreetMap / Overpass:** `© OpenStreetMap contributors` (ODbL).
- **OpenTopography / Copernicus DEM (`COP90`):** European Union / ESA / Airbus / DLR Copernicus DEM (`CC BY 4.0`) + OpenTopography attribution.
- **OpenWeather:** Official OpenWeather attribution text, hyperlink, and unmodified official logo.
- **MapTiler:** MapTiler logo (Free/non-commercial) and `© OpenStreetMap contributors` attribution.
- **RailRadar:** Independent transit disclaimer clarifying no affiliation with Indian Railways, CRIS, or IRCTC.
