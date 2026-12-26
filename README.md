# DexBank Render backend starter

This is a deliberately limited demo backend for the DexBank Android/WebView prototype. It is **not a production banking backend**: it has no durable user database, verified identity, OTP, real authentication, payments, transfers, or account balances.

## Current APK flow

The companion APK is labeled **DexBank**, uses package ID `com.dexterbanking.dexbank`, and is version 26.0. Its onboarding path reuses the existing phone/email screen, calls this server's account-name lookup proxy, presents a profile-details/photo screen, and then uses the existing passcode-creation and dashboard screens. The profile fields/photo and passcode are stored locally by the prototype; the passcode is not sent to this API. The demo session returns a zero-NGN-balance home response.

Returning access uses the app's existing local passcode/Android biometric lock flow. This is prototype behavior, not secure account authentication; local browser storage is not suitable for protecting a real banking credential. Do not use real banking passwords, PINs, or another person's personal data in this demo.

## Account-name lookup proxy

The APK calls `POST /api/account/resolve-name` on the Render service. The client sends only an account number; the backend fixes the bank code to `090405`, calls the upstream lookup service, and returns only `{ "ok": true, "accountName": "…" }`. The upstream URL, provider key, and bank code are not embedded in the APK or shown in its UI.

Set `MYHAPPR_API_KEY` as a Render environment secret. `render.yaml` declares this variable with `sync: false`, so Render prompts for it during Blueprint setup. The example string `mhk_your_api_key_here` is a placeholder, not a working key. Do not commit the real key, put it in a client config, or send it to the app.

The proxy accepts exactly 10 digits, without a `234` country prefix, beginning with `805`, `90`, `81`, `91`, `70`, or `71`. It has a separate limit of 10 lookup requests per client IP per 15 minutes and an 8-second upstream timeout. Upstream failures return generic messages without echoing provider responses.

The upstream response schema and live lookup are **not verified**: no real provider key was supplied for this build, and the provider has not been called. The server currently recognizes a non-empty account-name field at `accountName`, `data.accountName`, or `result.accountName`. Adjust `accountNameFromResponse()` if the provider's documented response shape differs.

## Demo API behavior

- `GET /health` reports that the demo service is running.
- `POST /api/demo/session` validates phone/email formatting in memory and returns an expiring demo token. The contact values are not verified, logged, or persisted. PIN/password fields are rejected.
- `GET /api/demo/home` accepts the demo Bearer token and returns a zero NGN balance and no transactions.

The Render URL configured in the companion APK is `https://demo-login-api.onrender.com`. If the service URL changes, update `APP_CONFIG.DEMO_API_BASE_URL` in the app and rebuild it.

## Run locally

Use Node.js 20 or newer. From this directory:

```bash
DEMO_MODE=true JWT_SECRET="$(openssl rand -hex 32)" PORT=10000 npm start
```

To test the proxy's missing-key behavior, start without `MYHAPPR_API_KEY`; it should return a generic unavailable response. A live lookup requires a valid server-side key and a provider response format matching the parser.

## Deploy to Render

1. Put this project in a Git repository and connect it to Render, or use the included Blueprint file `render.yaml`.
2. Deploy the `demo-login-api` web service. The Blueprint sets `DEMO_MODE=true`, asks Render to generate `JWT_SECRET`, and prompts for `MYHAPPR_API_KEY` as a secret (`sync: false`).
3. Confirm `GET /health` succeeds after deployment. Add the real provider key only in Render's environment settings, then redeploy if needed.
4. The APK already points to `https://demo-login-api.onrender.com`; it will not gain working lookup until the updated backend is deployed and the key is configured.
5. `ALLOWED_ORIGINS` defaults to `*` for this prototype. Restrict it if the deployment has a known set of browser origins.

## API contract

### `POST /api/account/resolve-name`

Request:

```json
{"accountNumber":"8051234567"}
```

Success response:

```json
{"ok":true,"accountName":"Example Customer"}
```

The client must not send `bankCode`, provider URLs, or provider keys. The server supplies bank code `090405` and reads the key from `MYHAPPR_API_KEY`.

### `POST /api/demo/session`

Request:

```json
{"phone":"+2348012345678","email":"demo@example.test"}
```

Returns `201` and an expiring Bearer token. Never include a PIN or password.

### `GET /api/demo/home`

Send `Authorization: Bearer <accessToken>`. Returns a demo profile, `balance: 0`, `currency: "NGN"`, and an empty transaction list.

## Verification status

The backend source passed syntax and local proxy validation/rate-limit checks. No upstream lookup was made because the only key supplied was the placeholder. The APK JavaScript syntax, package ID, version, embedded routes, alignment, and v2/v3 signature were checked. Full onboarding, device storage, and biometric behavior have not been exercised on a physical device or emulator. The v26 APK is signed with a debug certificate and may not update an install signed with a different key.
