# Changes

## 10.0.0 — 2026-12-29

- Promote the tested 10.0.0-beta.8 feature set to the stable release.
- Keep GNSS configuration diagnostics and vessel-center provenance visible without interrupting position or safety monitoring.

## 10.0.0-beta.8 — 2026-12-27

- Warn when Signal K publishes raw GNSS antenna positions while Dash resolves its own vessel center.
- Explain the distinction in GPS diagnostics without blocking position or safety monitoring.

## 10.0.0-beta.7 — 2026-12-27

- Clear a cached vessel length when Signal K reports zero, so the GNSS setup warning reflects missing dimensions.
- Refresh vessel geometry every minute even after all dimensions were initially available.

## 10.0.0-beta.6 — 2026-12-25

- Report GNSS antenna and vessel dimension configuration issues in the dashboard and GPS diagnostics.
- Show comparable GNSS source offsets and timing in the GPS diagnostics.

## 10.0.0-beta.5 — 2026-12-24

- Confirm persistent GNSS position jumps before accepting a new location and reject recent GNSS reports with fewer than four satellites.
- Smooth verified CCRP positions with a speed-adaptive EMA while preserving raw fix provenance and timestamps.
- Reset the position filter on source changes or long gaps; retain Signal K source priorities and report source changes without an artificial cross-antenna blend.
- Prefer verified CCRP fixes, but keep a valid antenna fix available as a provisional navigation position when no verified center exists. Keep suspected trajectory jumps out of the fallback.

## 10.0.0-beta.4 — 2026-12-24

- Resolve the selected Signal K position to the vessel reference point using GNSS offsets, correction mode, source priority and vessel dimensions.
- Expose the verified center, bow, hull and source diagnostics through the navigation API.
- Add AIS interface and satellite map improvements.

## 10.0.0-beta.3 — 2026-12-22

- Share the AIS register, vessel labels, area badges and inspection panel with AnchorGuard through the AIS UI v1 browser module.
- Add Esri World Imagery to the tile proxy up to native zoom 18. Satellite tiles share the existing disk budget and expire within eight hours or sooner if required by the provider.
- Combine simultaneous requests for the same satellite tile across displays.

## 10.0.0-beta.2 — 2026-12-22

- Track the actual inputs and expiry of derived wind, including WMM position dependencies.
- Report incomplete wind provenance and consistent AIS availability across HTTP and in-process readers.
- Expose historical received fixes for stationary vessels without creating observations from projections.
- Reuse AIS snapshots and copy history only on read to reduce the 1 Hz API overhead.

## 10.0.0-beta.1 — 2026-12-22

- Add versioned read-only HTTP and in-process APIs for Rotevista integrations, including Anchor Watch.
- Expose live navigation, environment, AIS, tracks, history, alerts and service health with measurement provenance.
- Preserve legacy endpoints and migrate the dashboard AIS read to the new API with a fallback.
- Document the integration contract and add API lifecycle, validity and compatibility tests.

## 9.6.2 — 2026-12-10

- Add a test command and Signal K CI workflow, and include release notes and product screenshots in the npm package.

## 9.6.1 — 2026-12-10

- Fix map tile compositing on Samsung Tizen so loaded tiles retain their map colours instead of washing out. Add a subtle 256 px loading grid in both day and night themes.
- Document the agreed improvement backlog and clarify its location in the project structure guide.

## 9.6.0-beta.9 — 2026-10-27

- Separate memoized chart grids, depth threshold lines and scale labels from the moving trace, retaining layout, thresholds and chart formulas.

- Unmount the four Wind sparklines while AIS is visible, stopping hidden SVG updates and chart timers while preserving data collection/history. Reopen Wind with current history and clock.

- Keep harbor badges and icons across unchanged refreshes; update position only when the area centre changes and icon only when visible content changes. Preserve appearance and blur.

- Keep harbor map polygons alive across refreshed area lists; update geometry/style only when changed and remove only departed areas.

## Changes included through 9.6.0-beta.8

- Normalize received AWA, native TWA/TWD, COG and true/magnetic heading through source selection at 1 Hz, preserving source time and 5-second expiry. Route shared clients and AIS wind/navigation context through selected inputs, with existing heading/WMM priorities.
- Move VMG calculation from WindEngine into SensorDerivedData with input provenance and dependency deadlines. Wind records the result, shared clients display it and pure shared simulation uses the same derivation. Preserve the existing formula and fallback rules.

- Normalize received STW, TWS and transducer depth through source selection at 1 Hz and DerivedData, with 5-second expiry and authoritative shared frames. Generalize the scalar source selector; preserve Wind fallback calculations, gust filtering and depth minima. AIS wind context consumes selected native TWS.

- Preserve dashboard configuration identity on unchanged polling/websocket updates, avoiding extra immediate Wind display ticks when the 1 Hz timer restarts.

- Route received AWS through source selection and normalization at 1 Hz, then DerivedData, Wind and shared clients. Keep source timestamps, 5-second expiry and the existing sustained-gust history filter; block direct AWS overwrites and retain pure simulation. Share speed-source scoring between SOG and AWS.

- Route own received SOG through SogNormalizer and SensorDerivedData, selecting sources by frequency and freshness with hysteresis. Preserve zero, original timestamps and existing 5-second expiry; block direct SOG overwrites in Wind, AIS fallback and normalized dashboard clients. GPS-derived speed remains deferred.

- Clarify AIS rest diagnostics with fix/time progress, position spread and nonzero excluded-fix counts; simplify prediction descriptions and display moving prediction rates in metres per minute.
- Show STATIONARY instead of speed in alert banners for stationary targets; remove the BETA badge from the live AIS map while preserving dev/simulation indicators.

- Initialize own-ship motion as stationary when the first valid GPS fix arrives before usable SOG. Preserve missing speed, AIS target startup rules and subsequent motion transitions.

- Simplify GPS source selection to freshness (50), accepted-fix reliability (30) and optional declared GNSS quality (20). Use a shared own-speed reference and a 50 m freshness window bounded to 15 seconds–4 minutes; missing speed uses 4 minutes.
- Carry the original fix deadline through DerivedData, Wind, AIS, own-motion tracking, mixed sessions and the GUI; preserve source timestamps and expire during connection loss.
- Add a read-only own GPS debug page with a bounded text log, copy and download; refresh the dev bridge every second.

- Replace the motion tracker with the reviewed two-state model: initial rest up to 0.5 kn, five real fixes over five minutes within a 50 m diameter for stopping, and net displacement across three positions for restarting.
- Use 50/150/300 m restart distances from the detected rest-area context; select own-ship positions across a five-minute history while AIS keeps its latest three reports.
- Preserve missing AIS SOG as null through ingestion, cache and shared frames; display --.- instead of a measured zero and avoid projecting targets without valid speed.
- Share the existing HarborDetector with the tracker and read upstream polygons in dev fallback sessions. Apply the geographic alert matrix in Module 4 and simulation: reduce distance/time limits once to 25% according to own/target area context; use bubble-only evaluation when both vessels are stationary. Preserve observed-entry, acknowledgement and snooze rules.

## 9.6.0-beta.1 — 2026-10-26

- Introduce SignalKReceiver, category-specific GPS normalization and SensorDerivedData as the shared own-position pipeline at 1 Hz. Preserve source timestamps, reject invalid/stale fixes, score available source quality, and use a stable source lock with failover.
- Feed the selected own position to Wind, AIS, motion tracking and dashboard frames. Prevent direct GPS updates and cached AIS fallbacks from overriding it; accept a valid backup with an older source timestamp.
- Evaluate optional same-source GNSS indicators and motion consistency without treating missing quality as zero or regular anchor swing as GPS scatter. Antenna-offset compensation remains deferred.
- Reuse the AIS motion tracker for own-ship rest detection and relaxed collision thresholds after confirmed rest.
- Unify stale AIS appearance across map icons, vectors, trails, selected labels and detail panels; omit unavailable CPA/TCPA from map labels.
- Organize server modules under ais, wind, session, simulation, shared and sensors; document module responsibilities and sensor contracts.
- Add deterministic GPS quality, source-selection and integration simulations. Physical-device validation of the new pipeline is still pending.

## 9.3.0-beta.4 — 2026-10-24

- Calculate nominal CPA as minimum hull clearance, including vessel dimensions and antenna offsets.
- Simplify category alarm limits, speed scaling and a shared prediction window; add bounded warnings from observed trajectory instability.
- Migrate legacy alarm settings once to red distances of 250/800/400 metres and a live base window of 10 minutes. Simulation keeps a 5-minute base window. Later user edits are preserved.
- Track slow departures and stationary jitter, retain compressed trails and project confirmed slow motion.
- Retain lost contacts with active alarms through normal recovery; preserve acknowledgement of contacts lost during snooze.
- Report old position data and motion timestamp inconsistencies without changing nominal risk decisions.
- Share target ordering across the engine and GUI; require 10 seconds of persistent same-colour priority before switching the banner.
- Move snooze into target details during inspection and delay banner snooze by 3 seconds after a target change.
- Improve iPhone viewport, safe-area positioning, target inspection, labels and stale-contact visibility.
- Add a mode menu at `?menu=1`, full simulation and live data combined with clearly labelled local simulated contacts. The base address opens live data directly.
- Translate relative bearings to plain English and hide COLREG guidance from alarm panels.
