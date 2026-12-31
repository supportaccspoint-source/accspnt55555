# AccsPoint — Digital Accounts, Keys & Subscriptions Marketplace (Next.js + PostgreSQL)

AccsPoint is a digital marketplace for software license keys, private accounts and subscriptions. The website is
built with **Next.js (App Router)** and **PostgreSQL**. Next.js serves the pages, the API route handlers and the
uploaded images. PostgreSQL stores all data.

## Quick start

Requirements: Node.js 20.9+ (22 recommended), npm and a PostgreSQL database (Neon).

```bash
npm install
cp .env.example .env   # set DATABASE_URL and SESSION_SECRET
npm run init           # creates missing tables and seeds demo data on an empty database
npm run build
npm start              # http://localhost:3000 (uses PORT from the environment)
```

For development with hot reload: `npm run dev`.

The server also checks the database on the first API call: if the tables are missing, it creates the schema and
seeds the demo data. Missing `SESSION_SECRET` values are generated once and written to `.env`.

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js development server |
| `npm run build` | Production build |
| `npm start` | Run the production server (`next start`) |
| `npm run init` | Create missing tables and seed demo data when the database is empty |
| `npm run smoke` | Run the API smoke test (`node scripts/smoke.js [baseUrl]`) |

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | `development` | `production` enables `Secure` session cookies |
| `SESSION_SECRET` | auto-generated | Signs the HttpOnly `ap_sid` session cookie |
| `DATABASE_URL` | — | PostgreSQL (Neon) connection string |
| `ACCS_PG_SCHEMA` | `public` | PostgreSQL schema used by the app |
| `PG_POOL_MAX` | `10` | Maximum pooled PostgreSQL connections |
| `ACCS_ALLOW_RESET` | unset | Guards `node server/db/init.js --reset` |
| `ADMIN_PASSWORD` | `Admin!2026` | Seeded SUPER_ADMIN password (seed time only) |
| `DEMO_PASSWORD` | `Demo!2026` | Seeded demo buyer password (seed time only) |
| `GOOGLE_CLIENT_ID` | — | Google Identity Services client ID (also configurable in Admin → Settings) |
| `TRUST_PROXY` | `0` | Set to `1` behind a reverse proxy |
| `APP_URL` | `http://localhost:3000` | Public base URL used for page metadata |

## Demo accounts

| Role | Email | Password | Notes |
| --- | --- | --- | --- |
| Super Admin | `admin@accspoint.io` | `Admin!2026` | Full access to `/admin` |
| Demo Buyer | `demo@accspoint.io` | `Demo!2026` | Wallet, orders, bids, deposits |
| Google Buyer | `maya@studio.dev` | — | `GOOGLE` provider, no password |
| Pending Buyer | `rafi@newbuyer.com` | `Demo!2026` | `PENDING` approval |

## Features

All pages and features of the original website are kept:

- **Storefront** (`/`): categories, search, sorting, pagination, product pages, Special Deals (`/deals`), auctions API,
  blog, CMS pages (`/about`, `/contact`, `/terms`, `/privacy`), custom pages (`/page/:slug`), contact form, notices,
  community popup, live support chat, dark mode, admin-managed header/hero/footer content.
- **Checkout** (`/confirm-purchase/:slug`): coupons, Special Deal pricing, wallet payment, order success page with keys
  and warranty instructions.
- **Crypto deposits**: 4-step wizard, duplicate TXID protection, manual approval flow.
- **Customer dashboard** (`/dashboard`): overview, purchases & keys, bids, deposits, activity, security, notifications,
  support tickets and chat.
- **Admin console** (`/admin`): overview, reports + CSV export, orders (refund/replace), deposits, wallets, products,
  keys, categories, coupons, Special Deals, users, support console, blog CMS, notices & popup, audit trail, settings and
  pages manager.

## Project structure

```
app/
  layout.js                 HTML shell: metadata, theme script, CSS and ordered client scripts
  [[...slug]]/page.js       SPA page route with server-side guards for /admin and /dashboard
  api/[...path]/route.js    API route handler (all /api/* methods)
  uploads/[name]/route.js   Serves uploaded images from PostgreSQL (with disk cache)
server/
  compat.js                 Small Request/Response router shim (req/res/next, signed cookies)
  app.js                    API pipeline: CSRF, body parsing, session loading, routing, errors
  db/                       pg pool, schema.pg.sql, schema bootstrap and demo seed
  lib/                      business logic (auth, pricing, deals, content, chat, uploads, limits, ...)
  routes/                   API route modules (auth, public, user, chat, admin/*)
public/                     Static assets: css, fonts, vendor libraries, frontend JS modules, images
scripts/smoke.js            End-to-end API smoke test against a running server
```

## Database

`server/db/schema.pg.sql` defines the PostgreSQL tables and is applied idempotently by `server/db/init.js`
(`CREATE TABLE IF NOT EXISTS` plus additive `ADD COLUMN IF NOT EXISTS`). Money is stored as integer cents and
timestamps as ISO-8601 UTC text.

## Security

- Server-side pricing, coupons and wallet totals; atomic checkout, refunds and deposit approval with row locks.
- Signed HttpOnly session cookie (`ap_sid`) backed by the `sessions` table; sessions rotate on login.
- CSRF protection: mutating `/api` requests need `X-Requested-With: XMLHttpRequest` and a same-origin `Origin`.
- One-time math CAPTCHA, rate limits, bcrypt password hashes, sandboxed rendering of admin HTML content.
- Security headers (CSP, nosniff, frame options, referrer policy) are set in `next.config.mjs`.
- Uploads are validated by MIME type, extension and magic bytes; images max 2 MB, key files TXT/CSV max 500 KB.

## Smoke test

```bash
npm start            # in one terminal
npm run smoke        # in another terminal (defaults to http://127.0.0.1:3000)
```

The smoke test checks public pages and APIs, CSRF, auth guards, captcha, admin and buyer endpoints, checkout preview,
coupons, duplicate deposit TXID handling, live chat (guest + registered), contact validation and uploads. It also
runs the deposit approval, checkout purchase, admin product and deal edit, and settings save flows, then removes the
test data it created (direct database cleanup needs `DATABASE_URL` in `.env`).

## Production checklist

- Set `NODE_ENV=production`, a strong `SESSION_SECRET`, `APP_URL` and `TRUST_PROXY=1` behind a TLS proxy.
- Change the seeded admin password and demo passwords before going live.
- Keep `DATABASE_URL` only in the environment.
- Persist `uploads/` if you want the disk cache; PostgreSQL is the source of truth for uploaded images.
