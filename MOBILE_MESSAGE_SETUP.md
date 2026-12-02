# Mobile Message SMS migration

The routing backend now sends delivery SMS through `POST https://api.mobilemessage.com.au/v1/messages`, using Basic authentication and a JSON `messages` array. The SMS provider code no longer calls Twilio.

Existing delivery reminder, daily schedule, ETA, failed-delivery and completed-delivery workflows continue to use their assigned groups and templates. Email, including pallet receipts, continues to use SMTP.

## Environment settings

Configure these values on **both the existing Render API service and its notification worker/cron**:

| Variable | Value |
| --- | --- |
| `MOBILE_MESSAGE_API_USERNAME` | The supplied API username, populated in the included private `.env` |
| `MOBILE_MESSAGE_API_PASSWORD` | The supplied API password, populated in the included private `.env` |
| `MOBILE_MESSAGE_SENDER` | `61485900133` |

The sender above was verified through the account's read-only `GET /v1/senders` endpoint and is its default shared sender. A branded sender requires approval on the provider account before changing this setting; `CompanyABC` in the sample request is a placeholder.

Keep the credentials in backend environment settings. The included `.env` is ignored by Git and should stay private. The example environment files contain placeholders. Render services need the values in their own environment configuration; committing source does not configure those services.

Preserve the existing database, Google Maps, SMTP, tracking, authentication, timezone and notification settings. `NOTIFICATIONS_ENABLED=true` is required on the existing notification worker for delivery notifications to run. This update does not automatically enable notifications or change the current sending schedule.

## Deploy

1. Update the routing backend with this archive's source, tests, `package.json` and `package-lock.json`.
2. Add the three environment values above to the API and notification worker/cron. Remove the old `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER` settings after switching both services.
3. Install and verify from the backend folder:

   ```sh
   npm ci
   npm run typecheck
   npm test
   npm run build
   ```

4. Deploy the API and the existing notification worker/cron from the same updated source. Keep their existing commands. The API entry point is `node dist/index.js`; the notification worker is `node dist/workers/delivery-notifications.js` (with `--once` if used by the existing scheduled cron).
5. Check the next intended delivery notification in the portal's notification history and the provider's message logs. `provider_id` now records Mobile Message's per-message `message_id`.

No database migration, new npm dependency, frontend update or Android/iOS rebuild is required for this provider change. The earlier pallet installation steps in the main README do not need to be repeated for this migration.

## Sending and failure handling

- Local Australian mobile numbers (`04xxxxxxxx`) and international Australian mobile numbers (`+614xxxxxxxx` or `614xxxxxxxx`) are accepted and normalized. Mobile Message supports Australian mobile destinations; landlines and overseas numbers are rejected locally without a provider request.
- Unicode text is preserved. URL shortening is disabled so tracking links retain their original URLs.
- Every message includes the existing notification UUID as `custom_ref`. An idempotency key is derived from that UUID and the exact payload, so an identical submission reuses the same key. The provider remembers these keys for 24 hours; the existing queue also excludes accepted and uncertain submissions from automatic retry.
- HTTP success alone is insufficient: the backend checks the individual result, recipient and `message_id` before recording acceptance. Acceptance confirms the provider accepted the request; it is not a handset delivery receipt.
- Authentication, account/credit and concurrency failures use the existing `blocked` state so the worker can try again after the issue is resolved, while the notification remains eligible.
- Invalid requests, recipient errors and unsubscribed/blocked recipients use `failed`. Recipient suppression does not enter an automatic retry loop.
- Network interruptions, ambiguous responses, server failures and idempotency conflicts use `unknown`. Review the provider's logs before considering a resend.
- Existing accepted or uncertain Twilio records keep their history and are not resent by this migration.

## Verification

TypeScript type checking and the production build passed. The full automated suite passed 90 tests, with one existing frontend/backend comparison skipped because the separate frontend is not part of this backend archive.

The provider tests mock HTTP and SMTP; they never send real messages. They cover request authentication and payloads, phone normalization, Unicode, idempotency, per-message acceptance, rejection and interruption handling, and unchanged SMTP behavior. Run the full suite and TypeScript checks with the commands above.

The supplied credentials and default sender were verified with a read-only sender lookup. No live SMS was sent as part of this update. Deployment and an intended live notification still need to be verified in your Render environment.

## Provider documentation

- [Mobile Message API documentation](https://mobilemessage.com.au/api-documentation)
- [API reference](https://mobilemessage.com.au/llms-full.txt)
- [Idempotency keys](https://help.mobilemessage.com.au/api/api-idempotency-keys)
