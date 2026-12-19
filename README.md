# PaySplit: Automated Salary Partitioning

PaySplit gives each verified user a dedicated virtual salary account. When a salary lands, it is split automatically into internal goal **Wallets** and external **Beneficiary** bank payouts, following the user's split rules in priority order (1 to 10). Every movement of money is recorded in a double-entry ledger. A separate **Admin portal** lets administrators manage users and send test salary pay-ins through the payment provider's sandbox.

---

## Contents

- [Video walkthrough](#video-walkthrough)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Tool choices](#tool-choices)
- [Folder structure](#folder-structure)
- [Prerequisites](#prerequisites)
- [Getting started](#getting-started)
- [Environment variables](#environment-variables)
- [Testing](#testing)
- [Sandbox testing guide](#sandbox-testing-guide)
- [Webhooks](#webhooks)
- [Background jobs](#background-jobs)
- [Deployment](#deployment)
- [Security notes](#security-notes)
- [Troubleshooting](#troubleshooting)

---

## Video walkthrough

Press play to watch a 4½-minute narrated walkthrough of PaySplit, from registration to an automatic salary split.

https://github.com/user-attachments/assets/387c51e5-15b8-4be9-90c4-b4a179cdd0a8

**What it shows**

| Time | Scene |
|------|-------|
| 0:00 | Landing page and registration, then email code verification |
| 0:33 | KYC: profile basics, identity check (BVN/NIN with Dojah), selfie liveness |
| 1:09 | Identity approved and dedicated salary account created; setup checklist (income, first wallet, beneficiary with automatic account-name lookup, first split rule) |
| 2:03 | Destinations: wallets and beneficiaries, creating a wallet |
| 2:33 | Split rules: adding a percentage rule for a beneficiary |
| 2:57 | Admin portal: sign-in, overview, users, test salary pay-in through the Monnify sandbox simulator |
| 3:45 | Back as the customer: dashboard after the split, transactions, split history, profile |

Video file: [`demo/paysplit-walkthrough-voiceover.mp4`](demo/paysplit-walkthrough-voiceover.mp4). Narration script: [`demo/voiceover-script.txt`](demo/voiceover-script.txt). The video was recorded against the sandbox, so all data in it is test data.

---

## Features

**Customer app**
- Sign up and sign in with email and password, or with a 6-digit email code (OTP). Includes password reset.
- KYC onboarding: profile basics, then identity (Nigeria: BVN or NIN; international: ID document), then a selfie liveness check.
- A dedicated virtual salary account (Monnify reserved account), created once KYC is approved.
- **Destinations:** internal Wallets and external Beneficiaries. Beneficiary bank accounts are confirmed with a name lookup, and account numbers are masked by default.
- **Split rules:** fixed amount or percentage, priority 1 to 10, and a full-or-skip allocation for each rule. Rules can be draft, active or paused.
- Automatic split when a salary arrives, plus a manual **Run Now** with a preview first.
- Dashboard, transaction history with filters, CSV and PDF statements and receipts, notifications and preferences, and a profile data export.

**Admin portal** (separate login and tokens)
- Overview figures, user list and user detail tabs.
- **Test salary pay-in:** opens a pay-in request. The admin then sends money to the user's reserved account with the Monnify bank simulator, and the provider's webhook confirms it and runs the split.

**Platform**
- Double-entry ledger: balances come from ledger entries, amounts are stored as integer minor units (kobo) and percentages as basis points.
- Idempotent webhooks and transfers, row locks on money movements, and transfer retry with reconciliation.
- Rate limits on authentication, KYC and money endpoints. Audit logs for sensitive actions.

## Tech stack

| Layer | Choice |
| :--- | :--- |
| Backend API | FastAPI, Pydantic v2, SQLAlchemy 2.0 (async), Alembic, APScheduler, SlowAPI, structlog, ReportLab |
| Database | PostgreSQL on Neon (`postgresql+asyncpg`). The tests use in-memory SQLite. |
| Object storage | Neon S3-compatible storage (AWS SigV4), with Supabase and local fallbacks |
| Payments | Monnify sandbox: reserved accounts, bank list and name lookup, disbursements, HMAC-SHA512 signed webhooks. A legacy HePaid adapter is kept for tests. |
| KYC | Dojah (Nigeria BVN/NIN and liveness) and Didit (international ID and liveness) |
| Email | Resend |
| Frontend | Next.js 15 (App Router, TypeScript), React 19, Tailwind CSS v3, TanStack Query, React Hook Form and Zod, Lucide icons |
| Testing | pytest and pytest-asyncio (backend); Node test runner and Playwright (frontend) |

Providers sit behind interfaces (`PaymentProvider`, `VerificationProvider` in `backend/app/integrations/base.py`), so each one can be swapped through configuration.

## Tool choices

Why each tool, sandbox and platform was picked. Where the role brief or scope named a different option, the table says what was used instead and why.

**Languages**
- **Python 3.12** for the backend and **TypeScript** for the frontend. Both are typed end to end: Pydantic models check every API request and response, and TypeScript types the frontend's API client.

| Area | Choice | Why |
| :--- | :--- | :--- |
| Backend framework | FastAPI, Pydantic v2, SQLAlchemy 2.0 (async), Alembic | Typed request and response schemas that map to the PRD requirements (FR-01 to FR-33). Async database access. OpenAPI docs are generated automatically at `/docs`. Alembic keeps schema changes in versioned migrations. |
| Background jobs | APScheduler, inside the API process | Runs the reminders, transfer reconciliation, collections sweep and monthly summaries without a separate worker service. Each job takes a Postgres advisory lock first, so it never runs twice, even with more than one instance. |
| Rate limiting and logs | SlowAPI, structlog | SlowAPI adds per-route limits to auth, KYC and money endpoints. structlog writes structured logs. |
| Documents | ReportLab | Builds the PDF statements and receipts on the server. |
| Database | Neon PostgreSQL (`asyncpg`) | Serverless Postgres with connection pooling. Postgres also gives the row locks used on money movements and the advisory locks used by the scheduler. The tests use in-memory SQLite, so they need no database. |
| Object storage | Neon S3-compatible storage (AWS SigV4), with Supabase and local fallbacks | Stores KYC selfies and ID images next to the Neon database, with no extra provider. |
| Payment sandbox | **Monnify sandbox** | Covers every payment feature PaySplit needs in one provider: reserved virtual accounts for salary collection, the Nigerian bank list and account name lookup, single disbursements, and HMAC-SHA512 signed webhooks. Its bank simulator lets an admin send test salary money into a user's reserved account, so test pay-ins go through the real provider event flow (FR-32). The brief names HePaid but allows any payment sandbox. The HePaid adapter is kept and tested, and `PAYMENT_PROVIDER` switches between them. |
| KYC sandbox | **Dojah** (Nigeria) and **Didit** (international) | Dojah handles Nigerian BVN and NIN checks and selfie liveness, as the brief asks Nigerian candidates to integrate Nigerian KYC. Didit covers international ID and liveness. Both sit behind the `VerificationProvider` interface, and a region router picks one. Only masked identifiers are stored. |
| Email | **Resend** (`noreply@paysplit.name.ng`) | Sends from a verified domain for OTP codes, password resets and split summaries. Resend is one of the email options in the scope. The brief names ZeptoMail, which is kept as an SMTP fallback (`EMAIL_PROVIDER=smtp`). |
| Frontend framework | Next.js 15 (App Router), React 19 | File-based routes for the customer app and the separate admin portal. Fonts load through `next/font`, with no extra dependency. |
| Styling | Tailwind CSS **v3** | Design tokens from the Figma file (colours, radii, fonts) live in `tailwind.config.ts`. Version 3 was chosen over v4 because v4's native binary crashes in this development environment. |
| Data and forms | TanStack Query, React Hook Form, Zod, Lucide icons | TanStack Query caches server data and refreshes it after changes. React Hook Form and Zod validate forms in the browser before anything is sent. |
| Testing | pytest and pytest-asyncio; Node test runner and Playwright | Backend tests run against in-memory SQLite with provider HTTP calls mocked. Playwright runs the browser tests for the frontend. |
| Hosting | **Render** (backend), **Vercel** (frontend), Neon (database) | All three have free tiers. Render runs the Python API as a web service; Vercel is made by the Next.js team and deploys it with no extra setup. |

## Folder structure

```text
pay_split/
├── backend/                        FastAPI service
│   ├── app/
│   │   ├── main.py                 App factory, CORS, rate limiter, routers, /health
│   │   ├── api/
│   │   │   ├── deps.py             Auth, email-verified and KYC-approved dependencies
│   │   │   └── routes/
│   │   │       ├── auth.py         Customer sign-up, OTP, login, refresh, password
│   │   │       ├── admin_auth.py   Admin login and profile
│   │   │       ├── admin.py        Admin overview, users, test pay-ins
│   │   │       ├── kyc.py          Profile basics, identity, liveness, status
│   │   │       ├── destinations.py Wallets, beneficiaries, banks, name lookup
│   │   │       ├── splits.py       Split rules, preview, Run Now, executions
│   │   │       ├── dashboard.py    Dashboard, transactions, statements, profile, notifications
│   │   │       └── webhooks.py     Monnify, HePaid and Didit webhooks
│   │   ├── core/                   Settings, enums, security (JWT, hashing), rate limits, logging, time helpers
│   │   ├── db/                     SQLAlchemy engine, session and models
│   │   ├── integrations/           Monnify, Dojah, Didit and HePaid adapters, provider factory
│   │   ├── schemas/                Pydantic request and response models
│   │   └── services/               Allocation, execution, ledger, provisioning, scheduler,
│   │                               notifications, email, statements, storage, audit
│   ├── alembic/                    Database migrations (alembic/versions/)
│   ├── tests/                      pytest suite
│   ├── requirements.txt
│   ├── pyproject.toml
│   └── .env.example                Template for backend/.env
│
├── frontend/                       Next.js app
│   ├── src/
│   │   ├── app/                    Routes (App Router)
│   │   │   ├── page.tsx            Landing page with the sign-in and sign-up modals
│   │   │   ├── kyc/                KYC onboarding
│   │   │   ├── dashboard/
│   │   │   ├── destinations/       Wallets and beneficiaries
│   │   │   ├── split-rules/
│   │   │   ├── transactions/
│   │   │   ├── profile/
│   │   │   └── admin/              login, overview, users, users/[id], settings
│   │   ├── components/
│   │   │   ├── layout/             CustomerShell, AdminShell
│   │   │   ├── onboarding/         Setup checklist
│   │   │   └── ui/                 Logo, Modal, StatusBadge, PrioritySlider
│   │   ├── context/                Auth context (customer and admin sessions)
│   │   └── lib/                    API client, types, formatting, allocation preview (+ tests)
│   ├── public/                     Brand logo and landing artwork
│   ├── e2e/                        Playwright tests
│   └── .env.example                Template for frontend/.env.local
│
└── README.md
```

## Prerequisites

- **Python 3.12**
- **Node.js 18.18 or newer** (developed on Node 24) and npm
- A **PostgreSQL** database. The project uses Neon; any Postgres 14+ works.
- Sandbox accounts for **Monnify**, **Dojah**, **Didit** and **Resend**, plus an S3-compatible bucket, to use the real integrations.

## Getting started

### 1. Backend

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env              # then fill in the values (see Environment variables)
alembic upgrade head              # create or upgrade the database schema
uvicorn app.main:app --reload --port 8000
```

- Health check: http://localhost:8000/health
- Interactive API docs (OpenAPI): http://localhost:8000/docs
- API base path: `/api/v1`

### 2. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local        # NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1
npm run dev
```

Open http://localhost:3000. The admin portal is at http://localhost:3000/admin/login.

### 3. Create an admin account

There is no public sign-up for admins. The easiest way is to set `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in `backend/.env` (or in your host's environment settings). On every server start, the backend creates that admin if no admin with that email exists yet. It never changes an existing admin, so a password changed later in the admin settings is kept.

To add more admins by hand, insert them into the `admin_users` table, using a password hash made with the app's own helper:

```bash
cd backend
.venv/bin/python -c "from app.core.security import hash_password; print(hash_password('choose-a-strong-password'))"
```

Then insert a row into `admin_users` with `first_name`, `last_name`, `email` and that `password_hash` (`id` is a UUID string). For example, use your database console:

```sql
INSERT INTO admin_users (id, first_name, last_name, email, password_hash, role_label, is_active, created_at, updated_at)
VALUES (gen_random_uuid()::text, 'Ada', 'Admin', 'admin@example.com', '<hash from above>', 'Super Admin', true, now(), now());
```

## Environment variables

### Backend (`backend/.env`)

Copy `backend/.env.example` and fill it in. Never commit `.env`.

| Variable | Purpose |
| :--- | :--- |
| `APP_ENV` | `development`, `staging` or `production`. In development, `localhost` and `127.0.0.1` are both accepted as CORS origins. |
| `FRONTEND_URL`, `CORS_ORIGINS` | Frontend address(es), comma-separated. In production, set these to the deployed frontend URL. |
| `JWT_SECRET_KEY`, `ADMIN_JWT_SECRET_KEY` | Separate signing keys for customer and admin tokens (at least 32 characters each, kept secret). |
| `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | First admin account, created once on server start if it does not exist yet. Optional: `BOOTSTRAP_ADMIN_FIRST_NAME`, `BOOTSTRAP_ADMIN_LAST_NAME`. |
| `JWT_ACCESS_TOKEN_EXPIRE_MINUTES`, `JWT_REFRESH_TOKEN_EXPIRE_DAYS` | Token lifetimes (defaults: 15 minutes and 30 days). Refresh tokens are single-use and rotated on every refresh. |
| `DATABASE_URL` | Postgres connection string. It is converted to `postgresql+asyncpg://` automatically. |
| `STORAGE_PROVIDER` | `auto`, `s3`, `supabase` or `local`. |
| `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_STORAGE_BUCKET` | S3-compatible storage for KYC images and receipts (Neon object storage). |
| `SUPABASE_*` | Optional storage fallback. Not needed when S3 is configured. |
| `PAYMENT_PROVIDER` | `monnify` (default) or `hepaid`. |
| `MONNIFY_BASE_URL` | `https://sandbox.monnify.com` for testing. |
| `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`, `MONNIFY_WALLET_ACCOUNT_NUMBER` | Monnify credentials. `MONNIFY_SECRET_KEY` also verifies the `monnify-signature` on webhooks; Monnify has no separate webhook secret. |
| `MONNIFY_SIMULATOR_URL` | Optional. Link shown to admins for sending test pay-ins. |
| `KYC_NG_PROVIDER`, `DOJAH_BASE_URL`, `DOJAH_APP_ID`, `DOJAH_PRIVATE_KEY` | Nigeria KYC (Dojah). The sandbox URL is `https://sandbox.dojah.io`. |
| `KYC_INTL_PROVIDER`, `DIDIT_BASE_URL`, `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` | International KYC (Didit). |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME` | Transactional email (OTP codes, alerts, summaries). |
| `SENTRY_DSN` | Optional error reporting. |
| `LOG_LEVEL` | Logging level (default `INFO`). |

`GET /health` lists any required key that is still a placeholder under `unconfigured_env_keys`.

### Frontend (`frontend/.env.local`)

| Variable | Purpose |
| :--- | :--- |
| `NEXT_PUBLIC_API_BASE_URL` | Backend API base, e.g. `http://localhost:8000/api/v1`, or `https://<backend-host>/api/v1` when deployed. |
| `NEXT_PUBLIC_APP_NAME` | Display name (`PaySplit`). |

## Testing

```bash
# Backend: unit and API tests (in-memory SQLite, provider HTTP mocked)
cd backend
.venv/bin/pytest -q

# Frontend
cd frontend
npx tsc --noEmit      # type-check
npm run lint          # ESLint
npm test              # unit tests (allocation and formatting helpers)
npm run test:e2e      # Playwright end-to-end tests
npm run build         # production build
```

The backend suite covers sign-up and login gating, KYC gating and the liveness rules, allocation maths, the ledger, Monnify webhook signing and replay, transfer retry and reconciliation, the scheduler jobs, rate limiting, exports and the admin test pay-in flow.

## Sandbox testing guide

The sandboxes only accept their own test data.

- **Dojah identity (Nigeria):** use NIN `70123456789` or BVN `22222222222`. Real numbers are rejected in the sandbox with "Wrong NIN Inputted". Real lookups need Dojah's live API (`https://api.dojah.io`) and live keys.
- **Liveness:** allow camera access, face the camera in good light, then take the shot. You can also upload a clear selfie instead.
- **Test salary pay-in (admin):**
  1. Make sure the user is KYC-approved and has a reserved account.
  2. In the admin portal, go to **Users**, choose **Pay salary**, enter an amount and continue.
  3. Send that amount to the account number shown, using the Monnify bank simulator.
  4. Monnify calls the webhook. The pay-in is confirmed, the split runs, and the result appears in the modal. Test credits are labelled "Salary (Test pay-in)".

## Webhooks

| Endpoint | Provider | Verification |
| :--- | :--- | :--- |
| `POST /api/v1/webhooks/monnify` | Monnify (transaction completion, disbursement) | HMAC-SHA512 of the raw body with `MONNIFY_SECRET_KEY` (`monnify-signature` header) |
| `POST /api/v1/webhooks/kyc/didit` | Didit | `DIDIT_WEBHOOK_SECRET` |
| `POST /api/v1/webhooks/hepaid` | HePaid (legacy) | HePaid webhook secret |

Register the Monnify URL in the Monnify dashboard as `https://<backend-host>/api/v1/webhooks/monnify`. For local testing, expose port 8000 with a tunnel such as ngrok (`ngrok http 8000`) and use the HTTPS address it gives you. Webhooks are idempotent, so a replayed event is recorded only once. A collections sweep every 15 minutes also picks up any credit whose webhook was missed.

## Background jobs

APScheduler runs inside the API process (timezone `Africa/Lagos`). Postgres advisory locks make sure each job runs only once, even with more than one instance.

| Job | Schedule | Purpose |
| :--- | :--- | :--- |
| Upcoming split reminder | Daily, 08:00 | Reminds users before their expected salary and split run |
| Pending transfer reconciliation | Every 5 minutes | Checks provider status for transfers still pending, and retries or fails them |
| Collections sweep | Every 15 minutes | Records salary credits whose webhook was missed |
| Monthly split summary | 1st of the month, 09:00 | Emails each user a summary of last month's splits |

## Deployment

**Backend (e.g. Render web service)**

| Setting | Value |
| :--- | :--- |
| Root directory | `backend` |
| Build command | `pip install -r requirements.txt` |
| Pre-deploy command | `alembic upgrade head`. On plans without pre-deploy, append it to the build command instead. |
| Start command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips='*'` |
| Environment | All backend variables, plus `PYTHON_VERSION=3.12.8` and `APP_ENV=production` |

`--proxy-headers` makes the app see the real client IP behind the host's proxy, which the rate limits and new-login alerts rely on. Because the scheduler runs in the web process, a single instance is recommended.

**Frontend (e.g. Vercel)**
- Root directory: `frontend`
- Environment: `NEXT_PUBLIC_API_BASE_URL=https://<backend-host>/api/v1`
- Add the frontend URL to the backend's `CORS_ORIGINS` and `FRONTEND_URL`.

**After deploying:** open `/health` on the backend, then update the Monnify webhook URL to the deployed backend.

## Security notes

- Secrets live only in environment variables and are never committed. `.env` and `.env.local` are git-ignored.
- Passwords are hashed. Customer and admin tokens use separate signing keys, and refresh tokens rotate on every use.
- BVN, NIN and account numbers are stored and shown masked. Identity numbers are sent in request bodies, never in URLs.
- Webhooks are signature-checked and idempotent. Money actions lock rows and use idempotency keys.
- Authentication, OTP, KYC and money endpoints are rate-limited. Sensitive actions are written to the audit log.

## Troubleshooting

| Symptom | Cause and fix |
| :--- | :--- |
| "Could not reach the PaySplit server" or every request fails in the browser | The backend is down, or the browser's address is not in `CORS_ORIGINS`. Add the exact origin you use (scheme, host and port). |
| "Wrong NIN Inputted" | The Dojah sandbox only accepts its test numbers (see the Sandbox testing guide). |
| Admin pay-in stays "Waiting for payment" | The webhook URL is not registered or not publicly reachable (check the tunnel or deployment). The 15-minute sweep catches it later. |
| Deployment shows old frontend | Check the pushed commit includes `frontend/` changes, and that Vercel's root directory is `frontend` and its production branch is `main`. |
| Uvicorn says "Could not import module 'main'" | Use `app.main:app`, and run it from the `backend` directory. |
