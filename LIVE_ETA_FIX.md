# Current-location live ETA fix — 1 December 2026

## Findings
The traffic calculation service already uses current driver GPS as its origin, the current server timestamp as departure, traffic-aware road travel durations and the configured stop service time. The failure was in running and displaying it: only the optional notification worker called the calculation, behind NOTIFICATIONS_ENABLED (default false), while the main API process never started it. The assigned-route table displayed seeded liveEtaSeconds values, which initially equal planned arrivals, without checking for a traffic calculation. Opening the modal paused route-list polling; its proof refresh updated status but not ETA fields.

## Changes
Backend: starts a live-ETA scheduler in the existing API service, independently of SMS/email. LIVE_ETA_ENABLED defaults to true. A shared PostgreSQL advisory lock prevents overlapping calculation by API replicas or the optional notification worker. Each instance checks every 30 seconds; existing next_eta_at and ETA_REFRESH_SECONDS govern routing frequency (default 300 seconds). Existing per-route Google request caps remain. The scheduler is stopped during shutdown. The optional notification worker also separates ETA processing from the notifications flag. No notifications are enabled by this fix.

Frontend: keeps fetching current route snapshots while the modal is open (15 seconds), updates ETA fields and the last-refresh time, and labels that mode Live details. Planned defaults are no longer presented as live: the table requires a Google traffic source and a recent calculation timestamp. Missing/stale/terminal estimates show a dash. Next-day estimates retain their day offset. ETA timezone is explicitly identified as Melbourne.

The existing driver GPS fix is still required. A route must be active with fresh <=100m GPS, valid stop coordinates and successful Google routing. This deployment does not fake a location, calculate from planned departure, or invent estimates from straight-line distance.

## Deploy both packages
1. Update and deploy the ROUTER / DRIVER backend source. Existing commands: npm ci, npm run build, npm start. The scheduler runs in that web process; a separate messaging worker is not required for ETA.
2. In that backend's Render environment, set LIVE_ETA_ENABLED=true explicitly. Keep NOTIFICATIONS_ENABLED at its existing value; enabling SMS/email is unnecessary. GOOGLE_MAPS_API_KEY must be a valid server key allowed to call the Google Routes API with billing enabled.
3. Update and deploy the ROUTE PLANNER frontend (route_planer): npm ci, npm run build.
4. Use the latest driver APK with precise/high-accuracy GPS, enter today's route and verify Route in progress. Wait roughly one scheduler tick (up to 30 seconds) for the first due calculation, then refresh/reopen Assigned Routes. The modal continues refreshing every 15 seconds. Later ETA calculations use ETA_REFRESH_SECONDS (default five minutes), not the UI polling interval. An API service that is stopped/asleep cannot calculate until it is running.
5. If no estimate appears, inspect the read-only diagnostic below; check accurate/recent GPS, active execution, Google routing errors or a request cap in last_error. Do not overwrite live ETA with planned times.

No new SQL migration or APK build is required for this backend/frontend update. Existing tracking/execution tables are used. Not deployed to the production services by this update.

## Timezone during Sri Lanka tests
DELIVERY_TIMEZONE defaults to Australia/Melbourne for the Australian production operation. At 13:48 Sri Lanka time on 1 Dec 2026, the corresponding Melbourne time is 19:18. A nine-minute travel duration would therefore display 19:27 Melbourne, equivalent to 13:57 Sri Lanka. Those are example durations, not measured travel times. Do not change the global production timezone merely for a test route.

## Read-only diagnostic (pgAdmin)
SELECT p.public_id, p.plan_date, d.username,
       e.started_at, e.ended_at, e.eta_updated_at, e.next_eta_at,
       e.last_error, e.request_count,
       l.lat, l.lng, l.accuracy, l.captured_at, l.received_at
FROM public.route_plans p
JOIN public.drivers d ON d.public_id = p.driver_id
LEFT JOIN public.mealcart_route_execution e
  ON e.plan_id = p.public_id AND e.plan_created_at = p.created_at::timestamptz
LEFT JOIN public.mealcart_driver_locations l ON l.driver_id = p.driver_id
WHERE p.public_id = 'RP-0034';

## Validation
Five ETA backend tests pass: actual GPS origin/current departure/traffic duration plus preceding service time; operation with notifications disabled; shared lock exclusion; release on errors/explicit disable; scheduler startup/no overlap/shutdown. Three display tests pass: no planned fallback, verified future and next-day formatting, and invalid/stale/completed values.
Backend build and frontend build/type check passed. Broader existing backend suite: 42 passed, one skipped; one legacy cross-project mobile test fails because its old VM fixture does not mock the newer expo-image-manipulator import in the separately updated driver source. That unrelated fixture was not changed. Browser visual tests, real Google calls and production GPS/ETA behavior were not executed here.
