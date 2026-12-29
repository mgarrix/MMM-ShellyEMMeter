# Changelog

All notable changes to this project will be documented in this file.

---

## [1.3.1] - 2026-12-29

### Changed
- Default `maxProduction` / `maxGrid` set to 1500 W / 3300 W, matching README and `config.sample.js`.
- Daily totals header translated through MagicMirror translations (`translations/en.json`, `translations/it.json`).

### Docs
- README updated with the new UI, daily totals and v1.3.0 screenshot.
- Removed old screenshots (`Production_v1.1.0.png`, `Production_v1.2.0.png`).

---

## [1.3.0] - 2026-12-29

### Added
- Daily energy totals (kWh, two decimals) shown in a column next to the Production gauge: production, grid withdrawal (↓), grid feed-in (↑) and consumption (production + withdrawal − feed-in).
- `node_helper` stores the start-of-day meter readings in `daily.json` (git-ignored) and resets them at midnight or when the Shelly counters restart.

### Changed
- Gauge arcs drawn as SVG paths with colour gradient, soft glow and a bright tip marker at the current value.
- Smooth transitions: arcs, tip markers and numeric values animate to each new reading.
- Flow lines now show round moving particles instead of dashes, rendered on a separate SVG layer so the animation does not repaint the gauges (CPU usage unchanged on Raspberry Pi 4).
- More compact layout: lower gauges moved up and module height reduced by about 45 px; gauge size unchanged.
- Thinner, less saturated voltage bar; the indicator and label glow with the colour of the current position.
- Voltage label unit changed from `v` to `V`.

### Chore
- Added `.gitattributes` and normalized line endings to LF.
- Added browser animation globals to `eslint.config.cjs`.

---

## [1.2.0] - 2026-03-27

### Changed
- Reworked UI with triangle SVG layout and three circular gauges (Production, Consumption, Grid).
- Animated dashed flow lines between nodes.
- Split consumption arc: solar share (blue) + grid withdrawal share (red).
- Dynamic grid gauge colour: green when feeding into grid, red when drawing from grid.
- DOM update strategy: incremental `updateValues()` path avoids full DOM rebuild on every data tick.
- `maxProduction` and `maxGrid` configuration options to set gauge full-scale values.

---

## [1.1.0] - 2025-08-23

### Added
- Voltage bar with gradient indicator showing mains voltage relative to a configurable nominal range.
- `voltageScale` configuration option (`nominal`, `tolerancePercent`, optional `min`/`max` override).

---

## [1.0.0] - 2023-08-14

### Added
- Initial release.
- Basic display of Shelly EM data (power, voltage, totals) via LAN polling.
- Configurable `refreshInterval` and `localuri`.
- Italian and English translations.



