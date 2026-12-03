# Completed routes are view-only in Route Planning

Deploy the routing backend first, then rebuild/deploy the route-planner frontend. No SQL migration or Android/iOS rebuild is needed. Existing historical routes and proof records are not changed.

A route is completed when it has at least one non-depot stop and all non-depot stops have Completed, Failed or Skipped outcomes. The return-to-depot marker is excluded. The rule applies to every date, including past dates. Empty or partly finished routes retain their existing behavior.

Completed routes can still be selected, viewed on the map and exported. They show Completed · Locked. Show editor, road edits, stop additions, polygon assignment, recalculation, reverse sequence, saving changes and deletion are blocked. A selection containing a completed route cannot be edited/deleted as a pair; deselect it to edit the other route. An already open transfer editor disables all mutations if completed progress is loaded.

The backend transfer preview and commit validator rejects completed-route modifications, including adding a new pending stop to a finished route. Existing version/hash checks still reject stale requests under the commit locks. Existing server guards retain recorded routes for single deletion, selected-route deletion and date clearing; recorded road edits and reversals are already rejected. The earlier completed-route driver-reassignment lock is retained.

Validation: frontend 32 tests passed; backend 112 tests (111 passed, one existing skip). TypeScript checks and production builds passed for both projects. New tests exercise read-only completed editor controls, a mounted editor receiving completed progress, all-failed/mixed outcomes, pending depot exclusion, backend append/recalculate rejection and deletion retention. No deployment or live database mutation was performed here.
