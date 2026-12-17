# PaySplit — Automated Salary Partitioning Platform

PaySplit automatically partitions incoming salaries into internal goal **Wallets** and verified external **Beneficiary** payouts in priority order (`1..10`), backed by a double-entry ledger, regional KYC onboarding, dedicated virtual salary collection accounts, and an isolated Administrator portal.

---

## Architecture & Tool Choices

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Backend API** | **FastAPI (latest)** + **Pydantic v2** + **SQLAlchemy 2.0 (async)** + **Alembic** | Strong typed request/response schemas matching PRD `FR-01`–`FR-33`, async database I/O, and automatic OpenAPI docs. |
| **Database** | **Neon PostgreSQL** (`postgresql+asyncpg`) | Serverless Postgres with `asyncpg` pooling and Alembic schema migrations (`alembic/versions/`). |
| **Object Storage** | **Neon S3-Compatible Bucket Storage** (AWS SigV4 / `boto3`, with Supabase & local test fallback) | Stores encrypted KYC selfies, ID documents, and PDF receipts directly alongside Neon branches. |
| **Payment Gateway** | **Monnify** (`PaymentProvider` port) | Dedicated reserved virtual accounts for salary collection, Nigerian bank lookup + name enquiry, single disbursements, and HMAC-SHA512 webhook reconciliation. (Legacy HePaid adapter retained for reference/tests.) |
| **Regional KYC** | **Dojah** (Nigeria BVN/NIN + liveness) & **Didit** (International ID + liveness) | Isolated behind `VerificationProvider` port with masked identifier persistence. |
| **Transactional Email** | **Resend** (`noreply@paysplit.name.ng`) | Verified domain delivery for 6-digit OTP verification, password resets, and split summaries. |
| **Frontend** | **Next.js (App Router, TypeScript)** + **Tailwind CSS v4** + **TanStack Query** | Matches the PaySplit Figma Design System (`Inter`, `#33A7F5`, `#0F324A`, `#fbfdff`) across all Customer and Admin screens with WCAG-compliant native `<dialog>` modals and semantic tables. |

---

## Required Environment Configuration

### Backend (`backend/.env`)
Copy `backend/.env.example` to `backend/.env` and verify/populate:
- `DATABASE_URL` — Neon PostgreSQL connection string (converted automatically to `postgresql+asyncpg://`)
- `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`, `MONNIFY_WALLET_ACCOUNT_NUMBER`, `MONNIFY_WEBHOOK_SECRET`
- `RESEND_API_KEY`, `EMAIL_FROM=noreply@paysplit.name.ng`
- `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `S3_STORAGE_BUCKET` (Neon Object Storage S3 credentials via `neon deploy` / Neon Console)
- `DOJAH_APP_ID`, `DOJAH_PRIVATE_KEY` (Nigeria KYC sandbox)
- `DIDIT_API_KEY`, `DIDIT_WEBHOOK_SECRET` (International KYC sandbox)

### Frontend (`frontend/.env.local`)
```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1
NEXT_PUBLIC_APP_NAME=PaySplit
```

---

## Running Locally & Testing

### Backend
```bash
cd backend
.venv/bin/alembic upgrade head
.venv/bin/pytest -v
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm run build
npm run lint
npm test
npm run dev
```
