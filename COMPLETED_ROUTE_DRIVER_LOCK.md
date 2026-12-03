# Completed-route driver lock

Deploy the routing backend first, then rebuild/deploy the route-planner frontend.
No SQL migration or Android/iOS app rebuild is required.

Assigned Routes disables Change driver in the route list and stop-details window once all non-depot stops are Completed, Failed or Skipped. A pending return to depot does not keep the route editable. Empty/depot-only routes are not treated as completed.

An open reassignment dialog rechecks refreshed progress and blocks submission when the route finishes. The authenticated backend also rejects completed-route changes with HTTP 409 / ROUTE_COMPLETED while holding the route lock, before any driver, session or audit writes. Pending/partially finished routes keep their existing reassignment behavior.

Validation: frontend 25 tests passed; backend 107 tests (106 passed, one existing skip). Both TypeScript checks and production builds passed. UI tests cover both disabled actions and an open dialog observing live completion; backend tests cover delivered/failed/skipped outcomes, pending depot, partially complete routes, stale versions and same-driver requests. No production deployment or live database changes were performed.
