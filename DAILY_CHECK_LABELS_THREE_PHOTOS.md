# Daily-check prompts, driver wording and three completion photos

Home greets the driver with G’Day and the pallet tile reads Palletts/Crates. The proof headings read Temperature Required and Recipient Name & Signature.

The Please complete the end-of-day vehicle check prompt now waits until ALL routes assigned to the driver for the day have no unresolved stops. Delivered, Failed and Skipped stops count as resolved. Fresh server day readiness is authoritative; otherwise the app checks matching cached route snapshots and local pending-sync outcomes across every assigned route. Missing or replaced route data does not trigger an early reminder. Home shows Start check done while work remains, and End check needed when the daily work is finished. Required Start checks and existing End submission gates remain enforced.

Completion needs 3–6 regular completion photos. The thermometer photo is separate and does not count toward that minimum. Partial drafts with fewer photos can still be saved, reopened and extended. Both the proof UI, durable local completion API and routing backend enforce the new minimum. Existing submitted receipts and history remain unchanged; idempotent receipt replays remain supported.

Deployment:
1. Sync any older offline completions before deploying the stricter backend. A new proof upload with fewer than three completion photos will be rejected, with its evidence retained for review.
2. Deploy Mealcart_Routing_Backend_Workflow_Update.zip using the existing environment/start commands. Run npm ci, npm test and npm run build as usual.
3. Apply ALL files from Mealcart_Android_Daily_Check_Photo_Update.zip inside the current Driver app folder beside package.json, merging src/test and replacing matching files. Include vehicle-end-ready.ts. Alternatively use the full updated Mealcart_Driver_Android_Workflow_Update.zip. Keep .env, signing settings and app data.
4. Restart Metro with npx expo start --clear.

No SQL migration or dependency change is required. This patch builds on the preceding Android updates.

Verification: 105 Android tests passed; routing backend 99 passed and 1 existing test skipped (100 total). Both TypeScript checks, routing production build and Android Hermes bundle passed. New regressions cover daily readiness across multiple routes, stale/missing/replaced cached routes, minimum photo counts in the app/API/server, and keeping the thermometer separate. Existing receipt replay, proof/failure, offline, signatures, report retention, route guards and completed-stop grouping tests remain passing. No production database/service, APK or physical-device test was performed here.
