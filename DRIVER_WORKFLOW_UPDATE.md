# Mealcart Android driver workflow update

This package updates the Android driver app, routing backend, route-planning frontend and booking backend that generates POD PDFs. The separate Apple app archive has not been changed. These are full source archives; APK/AAB builds and production deployment are separate steps below.

## What changed

### Failed delivery reasons

Both failure-report entry points now offer:

- Goods Not Received
- Incorrect Delivery Address
- Unable to Gain Access
- Shop Closed
- Rejected By Receiver
- Other — please type

Other needs at least three characters of explanation. The selected reason is saved through the existing offline failure queue and is available to the existing failure SMS/email templates after syncing.

### Completion location and optional note

Completing a delivery or collection captures a fresh GPS fix and compares it with the saved address coordinates. The warning radius is **200 metres**. A driver outside the radius sees a warning and can choose **Complete anyway**. Cancelling keeps their photos, signature and note.

GPS permission failure, a timeout, poor accuracy or missing address coordinates also produces a warning. Completion remains possible, with the unavailable/unverified result recorded explicitly.

The server calculates the distance itself and stores a snapshot with the completion receipt. The route-panel completion view and POD PDF show the actual latitude/longitude, expected coordinates, distance, radius, accuracy, capture time and warning acknowledgement. Within-radius completions also show actual coordinates. Previously recorded deliveries do not acquire invented GPS positions.

The optional delivery note is saved offline, sent with the proof and printed on the POD. Parcel scanning, scan-free completion, customer signature, temperature rules and tracking links continue to use the existing workflows.

### Daily vehicle checks

There is one start check and one end check per driver per date in **Australia/Melbourne**. Each is linked to all of the driver's assigned routes for that day. Additional routes are linked when started. Vehicle registration, driver account, signer name, recorded/server times, answers, photos and signature are retained.

Start of day requires:

- Crates taking out: a whole number, including zero.
- Store keys: Pass, Fail or Not applicable; notes can list the stores.
- Fuel card: Pass, Fail or Not applicable. Pass requires a card photo. Contractor drivers can select Not applicable with an explanation.
- Photos of the vehicle front, left side, rear and right side.
- Vehicle registration, driver name and driver signature.

End of day requires the returned crate count, fuel-card/shop-key status, driver name and a new signature. The four vehicle photos are optional at the end of the day, matching the supplied checklist. Each checklist item supports one photo and a note. Fail and Not applicable status selections require an explanation.

The start check is enforced before a new route starts. The end check is submitted after all of the driver's stops have been completed or reported failed/resolved. It closes the workday and prevents new route starts for that date. The Android app also requires the end check to be synced before signing out when a start check has been submitted.

Today's route download also caches the vehicle-check state for offline use. Checks and their photos/signature are saved locally before uploading; start checks sync before route sessions and deliveries, and end checks sync afterward. A lost response retries the same receipt UUID. Evidence needing review remains on the original driver's phone.

### Reports and retained routes

- Android: **Vehicle checks** on Home and inside the route screen; use the date field for history.
- Admin/staff: **Vehicle Check Reports** in the main menu, with date range, driver and route filters.
- Assigned Routes: **Vehicle checks** opens the reports for that route/date.
- Reports include original answers, photos, notes, driver signature and linked routes. **Print / save PDF** becomes usable after the evidence images load.
- Submitted reports and their media references are immutable. Routes with recorded progress, a started execution or a linked vehicle check cannot be deleted. Untouched pending routes remain removable. This protection covers individual release, selected-route deletion, date deletion and database deletion triggers.

## Deployment order

### 1. Shared PostgreSQL migration

Run **Mealcart_Driver_Workflow_Update.sql** in pgAdmin on the database used by the routing and booking services. The same script is inside the routing backend at `migrations/020_vehicle_checks_delivery_audit.sql`.

It creates three vehicle-check tables and adds record-retention triggers. It does not delete existing jobs, routes, proof or messaging records. Rerunning the migration was tested.

### 2. Routing backend

Use **Mealcart_Routing_Backend_Workflow_Update.zip** for the existing routing API project. Preserve the service's production environment settings and existing persistent upload disk. Vehicle-check photos and signatures use the same `UPLOAD_DIR` and authenticated proof-file service as delivery evidence.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Deploy the API and its existing notification worker/cron from the updated source. Continue using their existing start commands. The Mobile Message implementation, credentials/configuration and SMTP behavior are retained.

### 3. Booking backend / POD service

Use **Mealcart_Booking_Backend_POD_Update.zip** for the booking/customer-portal backend. This change is needed for the new coordinates, warnings and notes to appear in downloaded POD PDFs.

```sh
npm ci
npm test
```

Deploy using the existing booking service's start command and environment settings.

### 4. Route-planning frontend

Use **Mealcart_Route_Planner_Workflow_Update.zip** for the route-planning frontend. Keep its existing `VITE_API_URL`.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Deploy the resulting frontend through the existing hosting setup.

### 5. Android driver app

Use **Mealcart_Driver_Android_Workflow_Update.zip**. Keep the existing `EXPO_PUBLIC_API_URL`, Expo/EAS project and Android signing configuration. No native dependency was added to the mobile project.

```sh
npm ci
npm run typecheck
npm test
npx expo start --clear
```

For an installable test APK, use the existing preview profile:

```sh
npx eas-cli build --platform android --profile preview
```

For the Play Store AAB, use the existing production profile, which has version auto-increment enabled:

```sh
npx eas-cli build --platform android --profile production
```

Deploy the migration and server changes before installing the new Android build. The updated backend requires daily checks for route starts: older Android/iOS apps cannot submit those checks themselves. Coordinate the iOS rollout, or record the same driver's checks using the updated Android app until iOS support is added. The saved Apple archive remains unchanged.

Keep private `.env` files private and retain the production values already configured on each service.

## Verification and device acceptance

Automated checks cover the radius boundary, missing/inaccurate GPS, explicit warning confirmation/cancellation, notes, required check items, signatures, offline queues, lost-response retries, account isolation, daily gates, report filters, immutable PostgreSQL records and deletion retention. Real image encoding and PDF rendering were also tested. The report UI was exercised using React DOM tests. See `VERIFICATION.json` in the combined package for test totals.

TypeScript checks, both web/backend production builds and the Android Hermes bundle export passed. An installable APK/AAB was not built here, and no production database or delivery job was changed by this update.

After installing the APK, use a test route to verify:

1. A missing start check blocks the route. Complete it, including vehicle photos, fuel-card status/photo as applicable and driver signature.
2. Start the route; check the report links to each assigned route for the day.
3. Complete one stop within 200 metres and one outside. Confirm the outside warning allows completion, then inspect both POD PDFs and the optional note.
4. Test a selected failure reason and Other.
5. Repeat a completion and a vehicle check offline, restart the app and sync. Confirm evidence remains present until acknowledgement and is not duplicated.
6. Finish all stops, submit the end check and view both reports in the admin panel.
7. Confirm recorded routes cannot be deleted and an untouched pending route remains removable.
