# Route checks and keys update

Deploy the routing backend from Mealcart_Routing_Backend_Workflow_Update.zip first, using your existing environment and build/start commands. Then use the updated full Android source in Mealcart_Driver_Android_Workflow_Update.zip. Keep your existing .env and signing configuration. Restart Metro with `npx expo start --clear`. No SQL migration is needed for this change.

The route button now says Start check needed, End check needed, or checks completed according to today's saved/submitted checks. Starting a route still requires a valid Start check; an unfinished draft does not count. Offline saved checks retain the existing sync and validation rules.

Scan key is accessed inside Keys. The separate Home scan shortcut is removed. New Start vehicle checks omit store keys. End checks ask about returning the fuel card only. Fuel-card checks remain required as before. Existing immutable reports and old queued key evidence are preserved and accepted by the updated backend.

Validation: all 78 Android tests, Android TypeScript check and Android Hermes export passed. A focused backend checklist compatibility test passed for the shortened checklist, required photos and legacy key evidence. The full backend suite/build could not be rerun because required packages were unavailable in the offline dependency cache. No APK or physical-phone test was performed.
