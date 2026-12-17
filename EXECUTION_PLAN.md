# PaySplit — Technical Architecture, Tool Selection & Phased Execution Plan

> **Source Basis:** Strictly derived from the PaySplit Assessment Brief, PaySplit Project Scope (v0.1 Draft), PaySplit PRD (v1.2), HePaid Developer Docs & OpenAPI (`/openapi/product.json`), and the inspected PaySplit Figma sections (`Style Guide / Design system`, `Web App design` overview, and `Authentication` / `KYC` overview). Nothing outside these defined sources has been invented.

---

## 1. Stack & Tooling Selection (with Rationale)

### Frontend — Next.js (App Router) + TypeScript
- **Next.js (App Router) + TypeScript:** Enforces end-to-end type safety against the FastAPI OpenAPI schema, cleanly separates customer routes from isolated Admin routes (`FR-29`), and deploys to Vercel's free tier.
- **Tailwind CSS v4 (`@theme` CSS tokens):** Maps the exact Figma palette (`#33A7F5`, `#0F324A`, `#F7F7F7`, `#fbfbfb`, `#FF383C`, `#34C759`, `#FF9538`, Gray `50–850`, Blue `50–850`) and component spacing/radii directly to CSS variables without overriding an opinionated UI theme.
- **Radix UI Primitives + `iconsax-react`:** Radix provides accessible, unstyled dialogs, popovers, selects, and tabs (supporting WCAG 2.2 AA) so visual components match the Figma designs strictly; `iconsax-react` matches the `vuesax` icons referenced in the Figma layer tree (`vuesax/linear/notification`, `vuesax/bold/card`).
- **TanStack Query (React Query):** Manages server state, loading/empty/error states across every screen, and safe polling/refetching for async webhook transitions (`KYC Pending review`, virtual account provisioning, transfer settlement).
- **React Hook Form + Zod:** Validates registration, country-specific phone numbers, BVN/NIN formats, integer minor-unit conversions, and fixed/percentage split rules prior to API submission.
- **`openapi-typescript`:** Generates TypeScript API client types directly from FastAPI's `/openapi.json` contract.
- **Vitest + React Testing Library + Playwright + `axe-core`:** Covers unit logic (formatting, split previews), end-to-end flows, and automated WCAG 2.2 AA accessibility verification.

### Backend — FastAPI (Latest) + Python 3.12+
- **FastAPI (latest) + `uv`:** High-performance async I/O for HePaid, KYC, and SMTP calls, Pydantic v2 strict validation, automatic OpenAPI 3.1 contract generation, and clean dependency injection for AuthN/AuthZ and provider ports.
- **PostgreSQL (Neon or Supabase free tier) + SQLAlchemy 2.0 (async `asyncpg`) + Alembic:** Provides ACID transactions, `SELECT ... FOR UPDATE` row-level locking (preventing double-splitting under concurrency), immutable double-entry ledger constraints, and unique constraints for idempotency, pay cycles, and the 1-rule-per-destination constraint.
- **Pydantic v2 + `pydantic-settings`:** Enforces integer minor units (`int`, e.g., kobo/cents; no floats), strict input validation, and environment-based secret management.
- **PyJWT (`[crypto]`) + `pwdlib` (Argon2):** Issues JWT access tokens with strict role/scope isolation (customer vs. admin) and HTTP-only refresh token rotation alongside Argon2 password hashing.
- **`httpx` (async):** Non-blocking HTTP client with explicit timeouts, retry policies, and mandatory `Idempotency-Key` header injection on all HePaid write requests.
- **APScheduler (with PostgreSQL schedule locks):** Handles timezone-aware monthly pay-cycle monitoring, missed-run detection, and reconciliation sweeps without duplicate cycle execution.
- **`aiosmtplib` / `fastapi-mail` (ZeptoMail SMTP):** Sends transactional emails (`smtp.zeptomail.com`, port `587` TLS / `465` SSL) asynchronously with DB-backed deduplication.
- **WeasyPrint or ReportLab + Python `csv`:** Generates downloadable PDF transaction receipts and CSV/PDF account statements reconciled directly from the double-entry ledger.
- **SlowAPI + `structlog` + `sentry-sdk`:** Rate-limits sensitive auth/OTP/KYC/disbursement endpoints, emits structured JSON logs with PII/secret redaction, and captures runtime errors on Sentry's free tier.
- **`pytest` + `pytest-asyncio` + `respx`:** Verifies ledger zero-sum invariants, allocation math, idempotency, concurrency locking, KYC backend gating, and HePaid webhook HMAC signatures.

---

## 2. Key Cross-Document Constraints to Lock In

1. **HePaid 1-Wallet-Per-Customer Limit vs. Multi-Wallet PRD:**
   - HePaid allows at most **one open wallet per customer per currency** (`409 customer_has_wallet`), whereas PaySplit allows users to create multiple purpose-based Wallets (`Savings`, `Emergency`, `Rent`, `Bills`, `Education`, `Travel`, `Investment`, `Other`) plus a dedicated salary collection account.
   - **Design:** Provision one dedicated HePaid Virtual Account (`POST /v1/virtual-accounts`, requiring `Bvn` or `Nin` passed through for Nigerian gateways) as the salary collection rail, and model the user's Salary Collection Account and multiple purpose-based Wallets as distinct **double-entry ledger accounts** in PostgreSQL. External Beneficiary payouts execute via `POST /v1/transfers` (or `/v1/transfers/batches`).
2. **Sign-Up Modal (Figma) vs. Registration Form (PRD FR-01):**
   - PRD `FR-01` requires `First name`, `Last name`, `Email address`, `Password`, and `Confirm password` plus email verification.
   - Figma `Create an account` modal shows `First Name`, `Last Name`, `Email or phone number`, `Confirm`, followed by `Please check your email` (6-digit OTP).
   - **Action:** Confirm before Phase 4 implementation whether to include Password + Confirm Password on `Create an account` per PRD `FR-01` using the existing Figma input styling.
3. **Remaining Figma Close-Ups:**
   - Style Guide (`Colors`, `Buttons`, `Navigations`, `Cards` steppers/sliders/notification card), `Web App design` section map, and `Authentication` modals are inspected.
   - Close-ups for `KYC` details, `Setup Checklist`, `Dashboard`, `Transactions`, `My Wallet`, `Split Rules`, `Profile & Setting`, `Admin` (`Admin Login`, `Admin Dashboard`, `Manage Users`, `Settings`), and `Landing Page` remain to be captured before Phase 4 UI implementation.

---

## 3. Phased Execution Plan

### Phase 0: Remaining Figma Inspection, Spec Alignment & Sandbox Setup
- [ ] **Capture remaining Figma close-ups:** Inspect `KYC`, `Setup Checklist`, `Dashboard`, `Transactions`, `My Wallet`, `Split Rules`, `Profile & Setting`, `Admin`, `Landing Page`, and `Style Guide` typography scale directly from Figma (zero invented UI).
- [ ] **Resolve Auth form alignment:** Confirm Sign-Up form fields (`FR-01` email+password vs. Figma OTP flow).
- [ ] **Verify HePaid test credentials:** Run smoke check `GET https://hepaid-be-dev-14573850302.europe-west1.run.app/v1/product` with the provided `hp_test_sk_...` key; configure webhook URL + `whsec_...` signing secret in the HePaid Console.
- [ ] **Provision free sandboxes & infra:**
  - PostgreSQL database (Neon or Supabase free tier).
  - Nigeria KYC sandbox (e.g., Dojah / Smile ID / Prembly) + International KYC sandbox/adapter (e.g., Didit / Stripe Identity test mode).
  - Verify ZeptoMail SMTP connectivity (`smtp.zeptomail.com`).
  - Configure `.env.example` (no secrets committed to Git).

---

### Phase 1: Backend Foundation, Security & Database Schema
- [ ] **Initialize FastAPI project (`backend/`):** Set up `uv`, FastAPI app factory, `pydantic-settings`, `structlog` (with PII/secret scrubbing), `sentry-sdk`, CORS, SlowAPI rate limiting, and `/health` endpoint.
- [ ] **Design & migrate PostgreSQL schema (Alembic):**
  - `users`, `email_verifications` (6-digit OTP / token with expiry & resend rate limits), `refresh_tokens`, `admin_users` (isolated admin auth & RBAC).
  - `kyc_verifications` (region, provider, normalized status: `not_started | in_progress | pending_review | action_required | approved | rejected | re_verification_required`, masked identifier metadata, liveness result).
  - `salary_accounts` (dedicated virtual account details: bank name/code, account number, account name, provider reference, provisioning status, `expected_salary_day` `1..31`).
  - `wallets` (name, category, optional `target_amount_minor`, optional description, currency).
  - `beneficiaries` (name, category, `bank_code`, `bank_name`, `account_number` masked in responses, verified `account_name`, optional narration).
  - `split_rules` (unique constraint on `wallet_id` and `beneficiary_id` enforcing max 1 rule per destination; `allocation_method`: `fixed | percentage`; `allocation_value_minor_or_bps`; `priority` `1..10`; `status`: `draft | active | paused`).
  - `split_executions` & `split_execution_items` (unique `source_payment_ref` / `cycle_key`; tracks `trigger_type`: `automatic | manual`, `status`: `pending | successful | partially_completed | failed`, per-rule `requested_amount`, `allocated_amount`, `skip_reason`).
  - **Double-entry ledger:** `ledger_accounts`, `ledger_transactions` (unique `reference`), `ledger_entries` (immutable debit/credit entries per transaction summing to `0`; balances derived via ledger aggregation, never mutated in place).
  - `webhook_events` (unique `(provider, event_id)` deduplication), `notifications` (in-app + email delivery tracking), `audit_logs` (logins, KYC transitions, rule changes, disbursements, admin actions).
- [ ] **Implement AuthN/AuthZ & Admin Isolation (`FR-01`, `FR-02`, `FR-26`, `FR-29`, `FR-33`):**
  - Customer registration, email OTP verification, login, refresh rotation, forgot/reset password.
  - Separate Admin login, forgot/reset password, and profile update endpoints with strict role guards preventing customer tokens from accessing admin endpoints.
  - Backend KYC eligibility dependency (`require_kyc_approved`) gating split rule activation, virtual account usage, external transfers, and wallet-to-salary movements (`FR-06`).

---

### Phase 2: Provider Ports, Real Sandboxes & Notifications
- [ ] **Verification Port (`VerificationProvider`) & Region Router (Scope Appendix B, `FR-03`–`FR-05`):**
  - Profile setup endpoint (`country`, country-validated `phone_number`).
  - Region router selecting Nigeria (`BVN` or `NIN` + liveness) or International adapter, mapping provider webhooks/responses to normalized statuses and masking sensitive IDs.
- [ ] **Payments Port (`PaymentProvider`) & HePaid Adapter (`FR-07`, `FR-12`, `FR-28`):**
  - Always attach `Idempotency-Key` on writes; store and handle HePaid's `{ success, data, error }` envelope and error codes (`409`, `422`, `429`, `5xx`).
  - Virtual account provisioning (`POST /v1/virtual-accounts`) triggered on KYC approval with user's verified BVN/NIN.
  - Bank list (`GET /v1/banks`) and beneficiary account name enquiry (`GET /v1/banks/resolve`).
  - Outbound transfer execution (`POST /v1/transfers` / `/v1/transfers/batches`) and transaction verification (`POST /v1/transactions/{reference}/verify`).
  - Signed webhook receiver (`POST /v1/webhooks/hepaid`): verify `HePaid-Signature` (`t`, `v1` HMAC-SHA256 on raw request bytes within 5-min tolerance), deduplicate via `HePaid-Event-Id`, return `200` fast, and enqueue background settlement/reconciliation.
- [ ] **Transactional Email (ZeptoMail SMTP) & In-App Notifications (`FR-24`):**
  - Implement email templates & deduplicated dispatch for: Welcome/Email Verification OTP, Verification Result, Salary Received, Disbursement Receipt, Failed-Transfer Alert, Monthly Split Summary, and Security/New-Login Alert.
  - In-app notification feed + Notification Preferences endpoints.

---

### Phase 3: Core Money Engine, Scheduler, Receipts & Admin APIs
- [ ] **Wallets, Beneficiaries & Rule Management (`FR-09`–`FR-17`):**
  - CRUD for Wallets (block deletion if balance > 0 or pending tx), Beneficiaries (with bank lookup), and Split Rules (enforce 1 rule per destination; review before activation; reconfigure from destination detail view).
  - Internal `Move to Salary Account` (`FR-11`) recorded as an atomic double-entry ledger transfer between the Wallet ledger account and the Salary Collection ledger account.
- [ ] **Deterministic Allocation & Execution Engine (`FR-18`–`FR-20`, `FR-27`–`FR-28`):**
  - Integer minor-unit math (`kobo`/`cents`): percentage rules compute against the **original confirmed salary amount**; consistent rounding rule ensuring allocations never exceed available funds.
  - Evaluate active rules in ascending `priority` (`1` highest to `10` lowest; tie-break by `created_at` ascending) under `SELECT ... FOR UPDATE` row locking.
  - Full-or-skip rule: if `remaining_available < requested_amount`, record `Skipped — Insufficient Funds` with requested/available amounts and continue to next rule. Unallocated remainder stays in the Salary Collection Account.
  - Auto-trigger on confirmed `virtual_account.credited` webhook (guarded by unique payment reference); manual `Run Now` preview + execution on unallocated available salary funds only.
  - Reconcile `Pending` / uncertain transfers via `GET /v1/transfers/{reference}` and webhooks (`transfer.succeeded`, `transfer.failed`, `transfer.reversed`) before allowing retries.
- [ ] **Dashboard, History, Receipts & Statements (`FR-21`–`FR-23`):**
  - Authoritative ledger-derived balances (distinguishing confirmed salary received from internal Wallet movements and external transfers).
  - Paginated, searchable, filterable transaction history + transaction detail endpoint.
  - Downloadable PDF receipts and CSV/PDF account statements reconciling to ledger totals.
- [ ] **Scheduler & Admin Endpoints (`FR-08`, `FR-29`–`FR-33`):**
  - Monthly expected-salary-date helper (clamps day `29–31` to month-end; informational only—never triggers splits without confirmed funds), upcoming split alerts, missed-run checks, and stuck-transfer reconciliation job.
  - Admin endpoints: platform KPIs (total users, verified/unverified counts, total confirmed salary), user search & detail inspection, platform-wide salary transactions, and **Admin-initiated test salary pay-in** restricted strictly to verified users with provisioned salary accounts.
- [ ] **Automated Backend Test Suite (`pytest`):**
  - Unit & integration tests for minor-unit rounding/remainder, double-entry zero-sum invariants, priority & insufficient-funds skipping, concurrent/duplicate webhook & `Run Now` protection, RBAC/KYC gating, and HePaid HMAC signature verification.

---

### Phase 4: Next.js Frontend (Strictly Following Figma UI/UX)
- [ ] **Design System & App Shell (`Style Guide`):**
  - Configure Tailwind v4 tokens (`Colors`, typography, spacing, radii) and shared components matching Figma: `Button` (`Large`/`Small`, `Primary`, `Hover/Pressed`, `Inactive`, `Outline`, `Textlink`), desktop top nav (`Dashboard`, `Transactions`, `Destination`, `Split Rules`, Search, Notifications, Profile), mobile bottom pill nav, `Profile Verification Progress Bar`, `Setup Checklist` stepper, `Priority Slider (0–10)`, and `NotificationCard`.
- [ ] **Landing Page & Auth Modals (`Authentication`):**
  - Landing page, `Welcome back!` Sign-In modal, `Create an account` Sign-Up modal, `Please check your email` 6-digit OTP modal, `Welcome to PaySplit` modal, and Forgot/Reset Password flow.
- [ ] **KYC & Setup Checklist Flows (`KYC`, `Setup Checklist`):**
  - `Complete Onboarding` progress popover (`34%` ring), `Profile Basics` (country + phone), `Identity Verification` (Nigeria BVN/NIN vs. International fields), `Biometric Liveness` camera capture, verification status banners, and guided Setup Checklist (`Income` -> `Wallets` -> `Recipients` -> `Rule`).
- [ ] **Core Customer App (`Dashboard`, `My Wallet`, `Split Rules`, `Transactions`, `Profile & Setting`):**
  - Dashboard (KPIs, dedicated salary account copy/share, expected salary date, Wallets summary, recent splits/transactions, `Run Now` modal with allocation preview).
  - Wallets & Beneficiaries (`My Wallet` / `Destination` views, creation forms with *Save* vs *Save and Create Split Rule*, target progress bar, *Move to Salary Account*, masked beneficiary account numbers, bank resolve lookup, reconfigure linked rule).
  - Split Rules builder (fixed/percentage toggle, `0–10` priority slider, review & activate, pause/resume/edit/delete, split execution breakdown history).
  - Transactions table/mobile list, filters, search, detail drawer/page, receipt download, and CSV/PDF statement export.
  - Profile, security settings, expected salary date editor, and notification preferences.
  - Sensible default, empty, loading, error, and success states across all screens (PRD §10.7).
- [ ] **Admin Portal (`Admin`):**
  - Separate `/admin` login & forgot-password flow, KPI dashboard, searchable `Manage Users`, user detail inspector, platform salary transactions, Admin test salary pay-in flow & split breakdown viewer, and Admin settings.
- [ ] **Frontend Verification:**
  - Vitest component/logic tests, Playwright E2E happy + edge-case flows, and `axe-core` WCAG 2.2 AA accessibility audit.

---

### Phase 5: Deployment, E2E Verification & Submission Deliverables
- [ ] **Free-Tier Deployment:**
  - Deploy FastAPI backend + APScheduler to Render/Railway (or Fly.io) connected to Neon/Supabase PostgreSQL.
  - Deploy Next.js frontend to Vercel.
  - Register live HTTPS webhook URL in HePaid Console and verify `ping`, `virtual_account.credited`, and `transfer.*` deliveries.
- [ ] **End-to-End Smoke Verification:**
  - Run full journey on live URL: Sign Up -> Email OTP -> Profile & KYC + Liveness -> Virtual Account provisioned -> Create Wallets & Beneficiaries -> Create Split Rules -> Admin test salary pay-in / Monnify simulator credit -> Automatic split & `Run Now` -> Webhook reconciliation -> Receipts & CSV/PDF statement download -> Email notifications verified.
- [ ] **Final Deliverables:**
  - Clean Git repository with comprehensive `README.md` (setup, architecture, env vars, run & test instructions).
  - Required **Tool-Choice Writeup** (tools, sandboxes, platforms, languages, frameworks, and architectural trade-offs).
  - 3–5 minute demo video walking through the live product.
