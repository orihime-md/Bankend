# Demo login API starter (Render)

This is a deliberately limited starter for testing an existing app UI flow. It accepts syntactically valid test phone/email values without OTP or identity verification, creates an expiring demo session, and returns a home response with a zero NGN balance and no transactions. It is not a banking backend and has no account database, payments, transfers, or real authentication.

## What is already wired in the APK

The companion APK was patched to keep its existing screens and icon recolor. It uses the current phone/email login screen, the existing six-digit passcode screen, and the existing dashboard. The app has Android `INTERNET` permission and its WebView fetch block now allows only the demo API routes (`/api/demo/session`, `/api/demo/home`, and `/health`); the app's local mock API remains in place for other screens.

The current passcode page is an **entry** screen (“Enter your passcode”), not a PIN-creation screen. To preserve the existing UI, the demo accepts any six-digit entry locally and continues to the existing dashboard after the backend session and home response succeed. The passcode is not included in a network request and is not saved. If you specifically want the existing account-creation screen instead, that is a different flow and would need a separate wiring change.

The APK contains `DEMO_API_BASE_URL` in the embedded `APP_CONFIG`, currently set to `https://YOUR-SERVICE.onrender.com`. Until that placeholder is replaced with the real Render URL and the APK is rebuilt, it will not connect to a live service. The same placeholder is shown in `client/backend-config.example.js` for reference. Send the deployed HTTPS URL to have it inserted into the APK.

## PIN and personal-data handling

The phone number and email are checked in memory for basic formatting and immediately discarded by the server; they are not logged or persisted. The APK stores the entered contact values locally as part of its existing login flow. The six-digit passcode remains client-side only; the demo session request contains only `phone` and `email`. The API rejects a `pin` or `password` field. Demo contact information is not verified, and anyone can create a demo session. Do not use real banking credentials, a real banking PIN, or other people's personal information.

## Run locally

Use Node.js 20 or newer. From this directory, set a random secret and start the server:

```bash
DEMO_MODE=true JWT_SECRET="$(openssl rand -hex 32)" PORT=10000 npm start
```

The API listens on `http://localhost:10000`.

## Deploy to Render

1. Put this project in a Git repository and connect it to Render, or use Render's Blueprint flow with `render.yaml`.
2. Deploy the `demo-login-api` web service. The Blueprint sets `DEMO_MODE=true` and asks Render to generate `JWT_SECRET`.
3. After deployment, Render assigns an HTTPS service URL such as `https://demo-login-api.onrender.com`.
4. Replace `https://YOUR-SERVICE.onrender.com` in the APK's embedded `APP_CONFIG.DEMO_API_BASE_URL` and rebuild/sign the APK. The sample client config file is also provided for reference.
5. For tighter browser CORS controls, set `ALLOWED_ORIGINS` to the app's exact origin(s) where applicable; the starter defaults to `*` for simple demo testing.

## API contract

### `GET /health`

Returns `200` when the service is up:

```json
{"ok":true,"service":"demo-api","mode":"demo"}
```

### `POST /api/demo/session`

Request:

```json
{"phone":"+2348012345678","email":"demo@example.test"}
```

Returns `201` and an expiring Bearer token. Contact fields are syntax-checked in memory and not retained. Never include a PIN or password.

### `GET /api/demo/home`

Send `Authorization: Bearer <accessToken>`. Returns a demo profile, `balance: 0`, `currency: "NGN"`, and an empty transaction list.

## Smoke test

After starting locally:

```bash
curl http://localhost:10000/health
curl -X POST http://localhost:10000/api/demo/session \
  -H 'Content-Type: application/json' \
  -d '{"phone":"+2348012345678","email":"demo@example.test"}'
```

Use the returned `accessToken` in a `GET /api/demo/home` request with a Bearer authorization header. A PIN request should remain local to the app.

## Verification status

The API was smoke-tested locally for health, demo session creation, zero-balance home, rejection of PIN-bearing requests, and authentication enforcement. The APK archive, signature, embedded API routes/config, and Android network permissions were checked after rebuilding. No Render service has been deployed, and the full Android flow has not yet been exercised against a live Render URL or on a physical device/emulator.
