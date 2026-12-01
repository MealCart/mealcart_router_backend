# Customer completion proof update — 1 December 2026

## Included changes

- An active customer group's “Record food temperature at delivery” setting is resolved from the delivery booking owner's current group membership (with an explicit booking group fallback). The driver must enter the reading in degrees Celsius and capture a separate thermometer photo, alongside at least one regular completion photo. The server enforces the requirement too.
- Delivery and collection completion now asks the receiving customer for their name before opening the signature pad. The name and customer signature role are saved with the completion receipt. Historical driver signatures retain their legacy label.
- Pending delivery stops have “Complete without scanning” on the stop list, order details and proof screen. It skips only label scanning. Completion photos, customer name/signature and any required temperature evidence are still required. It records an explicit scan bypass and does not mark unscanned parcels as scanned.
- Offline drafts and queued completions retain the name, signature, temperature reading, thermometer image and bypass choice. Evidence is released only after the matching receipt is confirmed. Changed or deleted routes retain unsynced evidence for review.
- The portal Proof & photos tab shows the customer signer, temperature evidence and scan bypass. Both authenticated and tracking-link POD downloads include the temperature reading/photo and customer name/signature.
- Existing live ETA, precise location, route-cache reconciliation, directions and Excel export changes are retained. The router package also retains the working Google request correction: the first live request lets Google use the current departure time, and Google error bodies are included in diagnostics.

## Deployment order

1. Before rollout, let existing driver app installations finish syncing their pending work. Keep any unresolved local evidence; do not clear app data or uninstall to resolve it. Older queued proof without a customer name is not silently relabelled as customer-signed proof.
2. In pgAdmin connected to the shared Mealcart database, run **Completion_Evidence_Update.sql** (also supplied as the standalone mealcart_completion_evidence.sql). It adds proof_metadata to the two existing completion tables and preserves existing records. It is safe to rerun. The existing delivery and collection completion tables must already exist.
3. Deploy the updated **router backend**. The existing Render build command remains `npm ci --include=dev && npm run build`; start with `npm start`. Keep the current database, persistent proof disk, Google API configuration and POD_MEDIA_SECRET.
4. Deploy the updated **customer portal backend** using its existing build/start configuration. Keep its POD_MEDIA_SECRET matching the router backend and the same shared database. No new environment variables are needed.
5. Deploy the updated **customer portal frontend** with its existing build command (`npm run build`).
6. From the updated **driver app** project, use your usual EAS Android build profile. For an internal APK, run `npx eas-cli@latest build --platform android --profile preview`. Install the resulting build over the existing app. For store distribution use the existing production profile. The shared React Native changes also apply to iOS; an already uploaded App Store/TestFlight build does not change until a new iOS build is submitted.
7. Reopen a pending route while connected and open its completion screen. This refreshes the customer's current temperature requirement. Newly prepared offline routes include the setting.

All four projects must be deployed/installed together for this flow. An old app will not submit the new required customer-name field.

## Quick device check

1. Put the booking owner into an active customer group with temperature recording enabled. Assign a delivery to a driver and open it online.
2. Capture a regular delivery photo, enter the thermometer reading and capture its separate photo. Enter the customer's name, then collect their signature. Missing required evidence must keep completion disabled.
3. Try both normal parcel scanning and “Complete without scanning”. The latter must complete without inventing parcel scans.
4. Repeat a prepared stop offline, restart the app and reconnect. The original receipt and evidence should sync once.
5. In the portal, open the completed job's Proof & photos tab and download its POD. Confirm the name, customer signature, temperature reading/photo and scan-bypass note when applicable.
6. Check a collection: no parcel scans or delivery temperature prompt; customer name, photos and signature are required.

## Verification performed

- Router TypeScript build; 49 tests passed (one existing optional route-planner sibling-file comparison skipped).
- Driver TypeScript check; all 37 tests passed; Android release JavaScript bundle exported successfully.
- Portal production build and TypeScript check.
- Portal backend: all 58 tests passed, including authenticated evidence access and temperature POD generation.
- PostgreSQL-compatible migration/group lookup check: migration rerun preserves historical photos and current group flags are resolved correctly.
- Generated sample POD text checked for customer name, customer signature, temperature value and scan-free audit note, with a separate temperature-image page.

Physical camera, customer signing and real-network offline recovery must be checked on a device after installing the new build. Builds/tests here do not deploy your Render services or publish to an app store.
