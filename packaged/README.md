# ScanFlow

Sell-once web app: upload up to 25 invoice or receipt pages, preview a sample table, pay US$9, review the extracted rows, and download a CSV.

## Run locally

```bash
cd packaged
npm install
npm run build
npm start
```

The server listens on port 3000. Without `STRIPE_SECRET_KEY` or `GEMINI_API_KEY`, local preview uses sample checkout and sample extraction.

## Environment

| Name | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Live Stripe secret for Checkout |
| `STRIPE_PRICE_ID` | Defaults to `price_1UsHKsJX7P4FcFtYsDQH1zHZ` |
| `STRIPE_WEBHOOK_SECRET` | Optional. Enables signed Stripe webhooks and refund revocation |
| `GEMINI_API_KEY` or `AI_API_KEY` | Server-side vision key. Never exposed to the browser |
| `APP_BASE_URL` | Optional public origin. Otherwise derived from the request |
| `TURSO_DATABASE_URL` | Optional Turso database |
| `DATABASE_URL` | Optional Postgres database |
| `RESEND_API_KEY` | Optional delivery email |
| `DOWNLOAD_TOKEN_SECRET` | Optional. Generated and stored if unset |

Uploaded page images are deleted after a successful extraction.

## Tests

```bash
npm test
```

Tests stub Stripe and Gemini. They never call paid APIs.
