# IronDesk API (backend)

REST API for the IronDesk multi-tenant gym management app. Built with **Node.js, Express 4, MongoDB (Mongoose 8) and Zod**.

> Frontend docs and screenshots: [../client/README.md](../client/README.md)

---

## Contents

- [Requirements](#requirements)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [Multi-tenancy](#multi-tenancy)
- [Authentication & roles](#authentication--roles)
- [Security measures](#security-measures)
- [Data model](#data-model)
- [Business rules](#business-rules)
- [API reference](#api-reference)
- [Error format](#error-format)
- [Demo data](#demo-data)
- [Deploying to production](#deploying-to-production)

---

## Requirements

- Node.js **20+** (developed on Node 24)
- MongoDB **5+** (local, Docker or Atlas). Optional for development: `npm run dev:memdb` runs an in-memory MongoDB.

## Getting started

```bash
cd server
npm install
cp .env.example .env
# set JWT_SECRET to a random string of 32+ characters:
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

**Option A: no MongoDB installed (quickest)**

```bash
npm run dev:memdb
```

This starts an in-memory MongoDB, loads the demo data and runs the API with auto-reload. All data is lost when the process stops.

**Option B: real MongoDB**

```bash
# set MONGO_URI in .env, e.g. mongodb://127.0.0.1:27017/gym_saas or an Atlas URI
npm run seed     # optional: wipe the DB and load demo data
npm run dev      # API on http://localhost:5000
```

Health check: `GET http://localhost:5000/api/health` returns `{ "ok": true }`.

## Environment variables

Validated at startup by [src/config/env.js](src/config/env.js). The server exits with a clear message if any are invalid.

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `production` or `test` |
| `PORT` | `5000` | HTTP port |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/gym_saas` | MongoDB connection string |
| `JWT_SECRET` | none (**required**) | At least 32 characters. Signs session tokens. |
| `JWT_EXPIRES_IN` | `7d` | Session length |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Comma-separated list of allowed CORS origins |

Never commit `.env`. It is in `.gitignore`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start with `node --watch` against `MONGO_URI` |
| `npm run dev:memdb` | In-memory MongoDB + demo data + watch mode |
| `npm run seed` | **Wipes** the database in `MONGO_URI` and loads demo data (refuses to run in production) |
| `npm start` | Start without watch (production) |

## Project structure

```
src/
├── index.js                 entry point: calls start()
├── server.js                connects DB, starts HTTP server, graceful shutdown
├── app.js                   express app: helmet, cors, json limit, sanitize, rate limit, routes, errors
├── dev-memory.js            dev runner with mongodb-memory-server
├── config/
│   ├── env.js               zod-validated environment
│   └── db.js                mongoose connection
├── models/
│   ├── plugins/tenantScope.js   tenant isolation safety net (see below)
│   ├── Tenant.js            a gym (workspace)
│   ├── User.js              staff login (owner / manager / staff)
│   ├── Member.js            gym client
│   ├── Plan.js              membership package
│   ├── Subscription.js      a plan sold to a member, with embedded payments
│   └── Attendance.js        check-ins
├── middleware/
│   ├── auth.js              JWT cookie auth, requireRole, tenantFilter
│   ├── validate.js          zod validation into req.valid
│   ├── sanitize.js          strips $ / . keys (NoSQL injection)
│   └── error.js             404 + central error handler
├── validators/
│   ├── common.js            objectId, dates, phone, password, pagination, escapeRegex
│   └── schemas.js           request schemas per route
├── services/
│   ├── membership.js        aggregation: current subscription, days left, status, colour band, totals
│   ├── subscriptions.js     createSubscription (renewal start-date logic, plan snapshot)
│   └── defaults.js          starter plans, expiry band thresholds
├── controllers/             auth, members, subscriptions, analytics, plans, attendance, settings
├── routes/index.js          every route, its validator and its role guard
├── utils/
│   ├── ApiError.js          typed HTTP errors + asyncHandler
│   └── dates.js             calendar-date and timezone helpers
└── seed/                    demo data generator + CLI
```

Request flow: `route → validate (zod) → requireAuth → requireRole → controller → service/model`. Controllers read only `req.valid.*`, never raw `req.body`.

## Multi-tenancy

Every gym that signs up is a **Tenant**. All gyms share one database, and each record has a `tenantId`.

1. **Every tenant-owned model** uses the [`tenantScope`](src/models/plugins/tenantScope.js) plugin. It adds a required, indexed, immutable `tenantId` and **throws** if any `find / update / delete / count` runs without `tenantId` in its filter, or if an `aggregate` doesn't start with `$match: { tenantId }`. A forgotten filter is a crash in development, never a silent data leak.
2. **`tenantId` comes only from the verified JWT** (`req.user.tenantId`). It is never read from the body or the query string.
3. **Cross-tenant references are rejected.** For example, selling a plan checks that both the member and the plan belong to the caller's tenant.
4. Compound unique indexes are per tenant: `(tenantId, phone)`, `(tenantId, memberCode)`, `(tenantId, plan name)`.
5. Each tenant has its own **timezone** and **currency**. "Today", month boundaries and peak-hour reports use the gym's timezone.

The only deliberate bypass is `setOptions({ skipTenantCheck: true })`, used for login (find user by email), the global email-uniqueness check, and the seed script.

## Authentication & roles

- `POST /api/auth/login` sets a JWT in an **httpOnly, SameSite=Strict** cookie named `gym_token` (`Secure` in production). JavaScript can't read it, so it can't be stolen via XSS, and browsers don't send it on cross-site requests, which blocks CSRF.
- `Authorization: Bearer <token>` is also accepted, for API clients and tests.
- Every request reloads the user and tenant, so deactivated users and suspended gyms are locked out immediately.
- `tokenVersion` is embedded in the token and bumped on password change, deactivation or role change. That invalidates every existing session.

| Role | Can do |
|---|---|
| `owner` | Everything, incl. settings, staff, deleting payments/plans, cancelling subscriptions |
| `manager` | Everything except settings/staff and destructive corrections |
| `staff` (front desk) | Members, sell/renew plans, record payments, fee alerts, check-ins, view plans. **No** revenue reports, payments ledger or analytics |

Roles are enforced on the server in [routes/index.js](src/routes/index.js). The UI hiding is only a convenience.

## Security measures

| Threat | Mitigation |
|---|---|
| Data leak between gyms | `tenantScope` plugin + tenantId from JWT only |
| NoSQL operator injection | `sanitize` middleware strips `$`/`.` keys; zod enforces primitive types |
| Regex injection / ReDoS in search | User text is escaped with `escapeRegex` |
| Brute-force login | 20 attempts / 15 min on auth routes; 300 req/min globally |
| User enumeration | Same error message, and a dummy bcrypt compare when the email doesn't exist |
| Weak passwords | Min 8 chars, letter + number, max 72 (bcrypt limit); bcrypt cost 12 |
| XSS token theft / CSRF | httpOnly + SameSite=Strict cookie, CORS allow-list |
| Large-payload DoS | `express.json({ limit: '100kb' })`, pagination capped at 100 |
| Info leakage | `helmet`, `x-powered-by` off, no stack traces or 5xx messages in production |
| Mass assignment | zod strips unknown fields; `tenantId`, `role`, `amountPaid`, `feeStatus` are never client-settable |
| History tampering | Plan name/price/duration are snapshotted on each subscription. Plans with sales are deactivated, not deleted. Members are archived, not deleted. |

## Data model

```
Tenant 1──* User
Tenant 1──* Member 1──* Subscription *──1 Plan
                 │            └── payments[] (embedded)
                 └──* Attendance
```

**Subscription** (the core record):

| Field | Notes |
|---|---|
| `memberId`, `planId` | references |
| `planName`, `durationMonths`, `durationDays`, `price` | snapshot of the plan at time of sale |
| `discount`, `finalAmount` | `finalAmount = price − discount` (computed) |
| `startDate`, `endDate` | calendar dates (UTC midnight); `endDate` is inclusive |
| `payments[]` | `{ amount, mode, paidAt, reference, note, receivedBy }` |
| `amountPaid` | sum of payments (computed) |
| `feeStatus` | `paid`, `partial` or `unpaid` (computed, never sent by the client) |
| `isCancelled` | only allowed while nothing has been paid |

Totals and fee status are recomputed in a `pre('validate')` hook, so they can't drift from the payments. Overpaying is rejected.

## Business rules

**Current subscription.** A member's *current* subscription is their non-cancelled subscription with the **latest end date**, so an early renewal counts immediately.

**Membership status:** `active` (days left ≥ 0), `expired` (< 0) or `none` (never had a plan).

**Fee-alert colour bands** ([services/defaults.js](src/services/defaults.js)):

| Band | Days left | Meaning |
|---|---|---|
| 🔴 `red` | ≤ 0 | Expired (not renewed) or ends **today** |
| 🟠 `orange` | 1–2 | Ends in 1 or 2 days |
| 🟡 `yellow` | 3–5 | Ends in 3 to 5 days |
| 🟢 `green` | > 5 | Fine |

Change the thresholds in `EXPIRY_BANDS`. The aggregation in `services/membership.js` reads them from there.

**Renewal start date.** If no start date is given and the member still has an active plan, the new plan starts **the day after the current one ends**. Otherwise it starts today.

**Plan end date.** `start + N months (clamped to month end) + extra days − 1 day`. For example, a Quarterly plan from 17 Dec 2026 runs to 16 Mar 2027.

**Check-ins.** Allowed only with an active subscription. A second check-in within 30 minutes is rejected.

**Dates.** Calendar fields (`startDate`, `endDate`, `dob`) are stored as UTC midnight. Timestamps (`paidAt`, `joinedAt`, `checkInAt`) are real instants and are compared against the gym's local midnight via `zonedMidnight()` in [utils/dates.js](src/utils/dates.js).

## API reference

Base URL: `/api`. All bodies are JSON. All routes except auth require a session. Every list endpoint takes `page` (default 1) and `limit` (default 20, max 100) and returns `{ items, page, limit, total, pages }`.

Roles column: **O** = owner, **M** = manager, **S** = staff.

### Auth

| Method | Path | Roles | Body / query | Notes |
|---|---|---|---|---|
| POST | `/auth/register` | public | `gymName, ownerName, email, password, phone?, city?, timezone?` | Creates the tenant, its owner and 4 starter plans; sets cookie |
| POST | `/auth/login` | public | `email, password` | Sets cookie; returns `{ user, tenant }` |
| POST | `/auth/logout` | public | none | Clears cookie |
| GET | `/auth/me` | O M S | none | Current `{ user, tenant }` |
| POST | `/auth/change-password` | O M S | `currentPassword, newPassword` | Signs out other sessions |

### Members

| Method | Path | Roles | Body / query |
|---|---|---|---|
| GET | `/members` | O M S | `search, status (all\|active\|expiring\|expired\|none), expiringInDays, feeStatus (paid\|partial\|unpaid), planId, sort (newest\|oldest\|name\|endDate\|totalPaid)` |
| POST | `/members` | O M S | `name, phone, email?, gender?, dob?, goal?, address?, emergencyContact?, healthNotes?, joinedAt?, subscription?: { planId, startDate?, discount?, payment?: { amount, mode } }` |
| GET | `/members/:id` | O M S | Returns `member` (with `current`, `daysLeft`, `band`, `totals`), `subscriptions`, `planBreakdown`, `attendance` |
| PATCH | `/members/:id` | O M S | any member field |
| DELETE | `/members/:id` | O M | Archives (soft delete); history is kept |

Each member in list/detail responses includes:

```json
{
  "current": { "planName": "Quarterly", "endDate": "...", "finalAmount": 3500, "amountPaid": 2000, "dueAmount": 1500, "feeStatus": "partial" },
  "daysLeft": 2, "band": "orange", "membershipStatus": "active",
  "totals": { "purchases": 3, "totalBilled": 11500, "totalPaid": 10000, "totalDue": 1500 }
}
```

### Subscriptions, payments & fee alerts

| Method | Path | Roles | Body / query |
|---|---|---|---|
| GET | `/subscriptions/expiring` | O M S | `days` (default 5), `expiredWithin` (default 7), `band?`. Returns `{ items, counts: { red, orange, yellow, green } }` |
| GET | `/subscriptions` | O M | Plans sold. `month (YYYY-MM) \| from,to, planId, feeStatus, minAmount, maxAmount, search, sort (newest\|amount\|due)`. Includes `summary { count, billed, paid, due }` |
| GET | `/subscriptions/payments` | O M | Payment transactions. `month \| from,to, planId, mode, minAmount, maxAmount, search`. Includes `summary { count, total, avg }` |
| GET | `/subscriptions/member-spend` | O M | Per-member lifetime value: `plans[{ planName, times, paid }], purchases, totalPaid, totalBilled, totalDue, totalMonths`. Filters: `month \| from,to, planId, minPaid, maxPaid, search, sort (paid\|purchases\|due)` |
| POST | `/subscriptions` | O M S | `memberId, planId, startDate?, discount?, payment?: { amount, mode, paidAt?, reference? }, notes?` |
| POST | `/subscriptions/:id/payments` | O M S | `amount, mode, paidAt? (YYYY-MM-DD), reference?, note?` (must not exceed the due) |
| DELETE | `/subscriptions/:id/payments/:paymentId` | O | Correct a wrong entry |
| POST | `/subscriptions/:id/cancel` | O | Only if no payments recorded |

`mode` is one of `cash, upi, card, bank_transfer, other`.

### Plans

| Method | Path | Roles | Body |
|---|---|---|---|
| GET | `/plans` | O M S | Each plan includes `stats { active, sold, collected }` |
| POST | `/plans` | O M | `name, price, durationMonths, durationDays, description?, features[], color?, isActive?` |
| PATCH | `/plans/:id` | O M | any plan field |
| DELETE | `/plans/:id` | O | Deletes if never sold, otherwise deactivates |

### Analytics

| Method | Path | Roles | Query | Returns |
|---|---|---|---|---|
| GET | `/analytics/dashboard` | O M S | none | `members { total, active, expired, noPlan, newThisMonth }`, `fees { paid, partial, unpaid, pendingDues }`, `alerts { red, orange, yellow }`, `revenue { today, thisMonth, lastMonth }`, `checkinsToday`, `recentPayments` |
| GET | `/analytics/overview` | O M | `months` (1–36, default 12) or `from,to` | `monthly[{ month, revenue, payments, joins }]`, `plans[{ planName, sold, members, collected, avgTicket, perMonth }]` (ranked by money collected), `joins { byHour, byWeekday, peakHour, lowHour }`, `checkins { byHour, byWeekday, peakHour, lowHour }`, `paymentModes`, `retention { rate }`, `goals` |

### Attendance

| Method | Path | Roles | Body / query |
|---|---|---|---|
| GET | `/attendance` | O M S | `date?` (YYYY-MM-DD, default today in gym timezone) |
| POST | `/attendance` | O M S | `memberId` |
| DELETE | `/attendance/:id` | O M | none |

### Settings (owner only)

| Method | Path | Body |
|---|---|---|
| PATCH | `/settings/gym` | `name?, phone?, address?, city?, timezone?, currency?` |
| GET | `/settings/staff` | none |
| POST | `/settings/staff` | `name, email, password, role (manager\|staff), phone?` |
| PATCH | `/settings/staff/:id` | `name?, phone?, role?, isActive?, password?` (owner account can't be edited here) |

### Example

```bash
# log in and keep the cookie
curl -c jar.txt -H "Content-Type: application/json" \
  -d '{"email":"owner@ironforge.demo","password":"Demo@1234"}' \
  http://localhost:5000/api/auth/login

# members whose plan ends within 3 days and haven't paid
curl -b jar.txt "http://localhost:5000/api/members?status=expiring&expiringInDays=3&feeStatus=unpaid"

# highest-paying plans over the last 6 months
curl -b jar.txt "http://localhost:5000/api/analytics/overview?months=6"
```

## Error format

Every error response has the same shape:

```json
{ "success": false, "message": "Amount exceeds the pending due of 1500", "details": [{ "field": "amount", "message": "..." }] }
```

| Status | When |
|---|---|
| 400 | Validation failed, invalid id, business rule (e.g. overpayment) |
| 401 | Not logged in / session invalid |
| 403 | Wrong role, account deactivated, gym suspended |
| 404 | Not found **or belongs to another gym** (no difference, by design) |
| 409 | Duplicate (phone, email, plan name), already checked in |
| 429 | Rate limited |
| 500 | Unexpected; message is hidden in production |

## Demo data

`npm run seed` or `npm run dev:memdb` creates two gyms:

| Gym | Login (password `Demo@1234`) | Data |
|---|---|---|
| Iron Forge Fitness (Mumbai) | `owner@ironforge.demo`, `manager@ironforge.demo`, `desk@ironforge.demo` | 160 members, ~380 subscriptions, ~3,000 check-ins over 14 months |
| Pulse Fit Studio (Pune) | `owner@pulsefit.demo` | 45 members, used to verify isolation |

The generator is deterministic. Joining and check-in times follow realistic morning and evening peaks, and some members always fall into each red/orange/yellow band.

## Deploying to production

- Set `NODE_ENV=production`, a strong `JWT_SECRET`, a real `MONGO_URI` and your frontend URL in `CLIENT_ORIGIN`.
- Serve over **HTTPS**. The cookie is `Secure` in production.
- Best setup: serve the frontend and `/api` from the **same site** (reverse proxy) so the SameSite=Strict cookie works. If they are on different sites, change `sameSite` in [middleware/auth.js](src/middleware/auth.js) to `'none'` and keep `secure: true`.
- `trust proxy` is set to `1` for correct client IPs behind one proxy (rate limiting).
- Use a MongoDB replica set or Atlas, with backups.
