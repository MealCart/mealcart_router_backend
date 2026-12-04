# Direct customer settings update — 4 December 2026

## Workflow
Customer accounts continue to be created in the customer portal. In Route Planner, open Customers, search for an account and open its Settings. Select the existing email/SMS templates, enable the required notification channels, and set Temperature Required independently. Save applies only to that customer. No customer-group creation or editing remains; old /groups bookmarks redirect to Customers and group API endpoints return 410.

Email and SMS recipients still come from each booking, not the customer account contact details. Only active accounts with notifications and the relevant channel enabled receive automatic messages. Temperature Required applies to delivery proof independently of notification switches. Existing collection temperature behaviour and dedicated pallet transactional emails are unchanged.

## Required deployment order
1. Back up the shared database. Pause the existing notification worker and stop group-setting edits during cutover.
2. Run migrations/20261204_direct_customer_settings.sql in pgAdmin against the same database used by the routing backend and customer portal. The standalone migration supplied with this update is identical.
3. Deploy the updated ROUTING backend, then the updated ROUTE PLANNER frontend. Keep your existing environment/API/provider configuration; no localhost connection change is required.
4. Review Customers settings. The migration copies each existing customer's effective group settings and template assignments once. Inactive/unassigned groups remain disabled. Historical groups, memberships and message records are retained for audit only; they no longer control sending or temperature requirements.
5. Resume the notification worker after verification. Existing pending reminders are checked against current customer settings, and old/new reminder keys cannot cause duplicate sends.

The migration is transactional and can be rerun without overwriting direct customer edits. Customers created later appear automatically with notifications disabled until configured; no repeated migration is required. Later customers never inherit old groups.

## Compatibility
Customer portal customer creation is unchanged. Driver responses retain the existing temperatureRequired field, so no driver-app rebuild is required. Refresh unfinished delivery proof after changing a customer's temperature setting. Existing route assignment, locking, maps, vehicle checks and proof workflows remain intact.

Concurrent settings edits use version checks; refresh and reopen settings if another administrator saved changes. Template conflicts are validated per customer and channel/event (including reminder timing).

## Validation
Backend TypeScript build and frontend TypeScript/development/production builds passed. Backend: 112 passed, 0 failed, 1 pre-existing skipped. Frontend: 33 passed, 0 failed. PostgreSQL integration checks cover the real migration, isolated customer settings, notification recipients/channels, temperature requirements, stale edits, template conflicts, and legacy reminder duplicate prevention. React interaction checks cover settings selection, save payloads and stale-save errors.

No production database changes or real email/SMS sends were performed during preparation. Apply the SQL before starting the new backend. Do not deploy these packages to the customer-portal or booking-backend projects.
