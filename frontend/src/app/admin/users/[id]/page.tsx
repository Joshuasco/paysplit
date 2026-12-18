"use client";

import { useParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownLeft,
  BookOpen,
  ChevronRight,
  Eye,
  HeartPulse,
  Home,
  PiggyBank,
  Plane,
  Receipt,
  Send,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import {
  AdminPageHeading,
  CategoryChip,
  DataSection,
  SearchPill,
  SectionFooter,
  SegmentedFilter,
  SoftBadge,
  usePaged,
} from "@/components/admin/AdminSection";
import { Modal } from "@/components/ui/Modal";
import { ResponsiveTable, type Column } from "@/components/ui/ResponsiveTable";
import { apiFetch } from "@/lib/api";
import {
  formatDateBar,
  formatIsoDay,
  formatMoney,
  formatMoneyExact,
  formatOrdinalDay,
  formatRuleValue,
  formatShortDate,
} from "@/lib/format";
import type {
  AdminUserDetailOut,
  BeneficiaryOut,
  TransactionOut,
  WalletOut,
} from "@/lib/types";

type Tab = "transactions" | "split" | "wallets" | "beneficiary" | "profile";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "transactions", label: "Transactions" },
  { id: "split", label: "Split" },
  { id: "wallets", label: "Wallets" },
  { id: "beneficiary", label: "Beneficiary" },
  { id: "profile", label: "Profile & Verification" },
];

const PAGE_SIZE = 10;

// Wallet card tints sampled from the design (top of the gradient → bottom) and icon tiles.
const WALLET_TINT: Record<string, { from: string; to: string; tile: string }> = {
  Green: { from: "#EBFFEE", to: "#FBFFFC", tile: "#0F9523" },
  Orange: { from: "#FFEDE9", to: "#FFFCFB", tile: "#FC4F24" },
  Purple: { from: "#F1E6FF", to: "#FCFAFF", tile: "#8A38F5" },
  Blue: { from: "#EBF6FF", to: "#FBFDFF", tile: "#33A7F5" },
};

const WALLET_ICON: Record<string, LucideIcon> = {
  Travel: Plane,
  Vacation: Plane,
  Emergency: HeartPulse,
  Rent: Home,
  Bills: Receipt,
  Education: BookOpen,
  Investment: TrendingUp,
  Savings: PiggyBank,
};

/** Destination icon, amount colour and sign by direction (design: wallet blue, beneficiary red, salary green). */
function txStyle(t: TransactionOut): { icon: LucideIcon; iconClass: string; amountClass: string; sign: string } {
  switch (t.tx_type) {
    case "wallet_allocation":
      return { icon: Wallet, iconClass: "text-[#33A7F5]", amountClass: "text-[#33A7F5]", sign: "-" };
    case "beneficiary_transfer":
    case "fee":
      return { icon: Send, iconClass: "text-[#E5484D]", amountClass: "text-[#E5484D]", sign: "-" };
    default:
      // salary_received, wallet_to_salary, refund_reversal: money into the salary account.
      return { icon: ArrowDownLeft, iconClass: "text-[#0F9523]", amountClass: "text-[#0F9523]", sign: "" };
  }
}

function matches(q: string, ...fields: Array<string | null | undefined>) {
  const s = q.trim().toLowerCase();
  return !s || fields.some((f) => (f ?? "").toLowerCase().includes(s));
}

/** Next date the salary split runs, e.g. "Jan 25th" (from the user's expected salary day). */
function nextSplitDate(day: number | null): string {
  if (!day) return "—";
  const now = new Date();
  const lastDay = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
  let y = now.getFullYear();
  let m = now.getMonth();
  if (now.getDate() > Math.min(day, lastDay(y, m))) {
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  const d = Math.min(day, lastDay(y, m));
  const ordinal = formatOrdinalDay(d).replace(" of month", "");
  return `${new Date(y, m, d).toLocaleDateString("en-US", { month: "short" })} ${ordinal}`;
}

function transactionColumns(): Column<TransactionOut>[] {
  return [
    {
      key: "ref",
      header: "Reference",
      primary: true,
      className: "max-w-[220px]",
      cell: (t) => (
        <p className="text-[#101828] lg:truncate [overflow-wrap:anywhere]" title={t.reference}>
          {t.reference}
        </p>
      ),
    },
    {
      key: "dest",
      header: "Destination",
      cell: (t) => {
        const { icon: Icon, iconClass } = txStyle(t);
        return (
          <span className="inline-flex items-center gap-2 text-[#101828]">
            <Icon className={`h-3.5 w-3.5 shrink-0 ${iconClass}`} aria-hidden="true" />
            {t.destination_label}
          </span>
        );
      },
    },
    { key: "cat", header: "Category", cell: (t) => <CategoryChip>{t.category_label}</CategoryChip> },
    { key: "date", header: "Date", className: "whitespace-nowrap text-[#101828]", cell: (t) => formatDateBar(t.created_at) },
    { key: "status", header: "Status", cell: (t) => <SoftBadge status={t.status} /> },
    {
      key: "amount",
      header: "Amount",
      className: "whitespace-nowrap",
      cell: (t) => {
        const { amountClass, sign } = txStyle(t);
        return (
          <span className={`tabular-nums ${amountClass}`}>
            {sign}
            {formatMoney(t.amount_minor, t.currency)}
          </span>
        );
      },
    },
  ];
}

export default function AdminUserDetailPage() {
  const params = useParams<{ id: string }>();
  const userId = params.id;
  const [tab, setTab] = useState<Tab>("transactions");

  const { data: detail, isLoading } = useQuery({
    queryKey: ["admin-user-detail", userId],
    queryFn: () => apiFetch<AdminUserDetailOut>(`/admin/users/${userId}`, { scope: "admin" }),
  });

  const fullName = detail ? `${detail.profile.first_name} ${detail.profile.last_name}` : "";

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:py-8 md:px-8">
        <AdminPageHeading
          title="Users"
          crumbs={[
            { label: "Dashboard", href: "/admin" },
            { label: "Manage Users", href: "/admin/users" },
            ...(fullName ? [{ label: fullName }] : []),
          ]}
        />

        {isLoading || !detail ? (
          <div className="h-64 animate-pulse rounded-3xl bg-[#F9F9F9]" />
        ) : (
          <>
            <ProfileCard detail={detail} />
            <StatCards detail={detail} onOpen={setTab} />

            <div
              role="group"
              aria-label="User details sections"
              className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-[#F9F9F9] p-1 text-[13px] [scrollbar-width:none] sm:inline-flex"
            >
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 ${
                    tab === t.id ? "bg-[#EDEDED] font-medium text-[#101828]" : "text-[#A3A3A3] hover:text-[#475467]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === "transactions" && <TransactionsTab detail={detail} />}
            {tab === "split" && <SplitTab detail={detail} />}
            {tab === "wallets" && <WalletsTab detail={detail} />}
            {tab === "beneficiary" && <BeneficiaryTab detail={detail} />}
            {tab === "profile" && <ProfileTab detail={detail} />}
          </>
        )}
      </div>
    </AdminShell>
  );
}

function ProfileCard({ detail }: { detail: AdminUserDetailOut }) {
  const p = detail.profile;
  const initials = `${p.first_name?.[0] ?? ""}${p.last_name?.[0] ?? ""}`.toUpperCase();
  return (
    <div className="flex min-w-0 items-center gap-4 rounded-[20px] bg-[#F9F9F9] p-5 sm:gap-5 sm:p-8">
      <span
        aria-hidden="true"
        className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#0F324A] text-lg font-semibold text-white sm:h-[68px] sm:w-[68px] sm:text-xl"
      >
        {initials}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-normal text-[#101828] sm:text-[26px] sm:leading-tight">
            {p.first_name} {p.last_name}
          </h2>
          <SoftBadge status={p.kyc_status} label={p.kyc_status === "approved" ? "Verified" : undefined} />
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="min-w-0 text-sm text-[#101828] [overflow-wrap:anywhere] sm:text-base">{p.email}</p>
          <p className="text-xs text-[#475467]">
            Country: {p.country || "—"}
            <span className="ml-3">Joined: {formatIsoDay(detail.summary.created_at)}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

function StatCards({ detail, onOpen }: { detail: AdminUserDetailOut; onOpen: (t: Tab) => void }) {
  const balance = detail.wallets.reduce((sum, w) => sum + w.available_balance_minor, 0);
  const categories = new Set(detail.beneficiaries.map((b) => b.category)).size;
  const cards: Array<{ label: string; value: ReactNode; sub?: string; tab: Tab }> = [
    {
      label: "Active Wallet",
      value: detail.wallets.length,
      sub: `Cumulative balance: NGN ${(balance / 100).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      tab: "wallets",
    },
    {
      label: "Saved Beneficiaries",
      value: detail.beneficiaries.length,
      sub: `Across ${categories} ${categories === 1 ? "category" : "categories"}`,
      tab: "beneficiary",
    },
    {
      label: "Active Split Rule",
      value: detail.split_rules.filter((r) => r.status === "active").length,
      tab: "split",
    },
    { label: "Expected Salary Date", value: formatOrdinalDay(detail.profile.expected_salary_day), tab: "profile" },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((c) => (
        <button
          key={c.label}
          type="button"
          onClick={() => onOpen(c.tab)}
          className="flex min-h-[100px] min-w-0 flex-col sm:min-h-[120px] rounded-[20px] bg-gradient-to-b from-[#ECF7FF] to-[#FAFCFF] p-5 text-left transition hover:from-[#E2F2FF]"
        >
          <span className="flex w-full items-center justify-between gap-2 text-sm text-[#101828]">
            {c.label}
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </span>
          <span className="mt-auto pt-4 text-[28px] sm:pt-6 font-semibold leading-none text-[#101828]">{c.value}</span>
          <span className="mt-2 min-h-[16px] text-xs text-[#475467] [overflow-wrap:anywhere]">{c.sub ?? ""}</span>
        </button>
      ))}
    </div>
  );
}

function TransactionsTab({ detail }: { detail: AdminUserDetailOut }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "wallet" | "beneficiary">("all");
  const rows = useMemo(
    () =>
      detail.transactions.filter(
        (t) =>
          (kind === "all" ||
            (kind === "wallet" && (t.tx_type === "wallet_allocation" || t.tx_type === "wallet_to_salary")) ||
            (kind === "beneficiary" && t.tx_type === "beneficiary_transfer")) &&
          matches(q, t.reference, t.destination_label, t.category_label),
      ),
    [detail.transactions, kind, q],
  );
  const { page, pages, setPage, slice } = usePaged(rows, PAGE_SIZE, `${kind}|${q}`);
  return (
    <DataSection
      title="Financial Activity"
      tools={
        <>
          <SearchPill value={q} onChange={setQ} label="Search transactions" />
          <SegmentedFilter
            label="Filter transactions"
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: "All" },
              { value: "wallet", label: "Wallet" },
              { value: "beneficiary", label: "Beneficiary" },
            ]}
          />
        </>
      }
      footer={<SectionFooter shown={slice.length} total={rows.length} noun="activity entries" page={page} pages={pages} onPage={setPage} />}
    >
      <ResponsiveTable
        variant="boxed"
        tableFrom="lg"
        caption="Financial activity"
        rows={slice}
        rowKey={(t) => t.id}
        empty="No transactions match."
        minTableWidth="min-w-[860px]"
        columns={transactionColumns()}
      />
    </DataSection>
  );
}

function SplitTab({ detail }: { detail: AdminUserDetailOut }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "paused">("all");
  const rows = detail.split_rules.filter(
    (r) => (status === "all" || r.status === status) && matches(q, r.name, r.destination_label),
  );
  return (
    <DataSection
      title="All Split Rules"
      tools={
        <>
          <SearchPill value={q} onChange={setQ} label="Search split rules" />
          <SegmentedFilter
            label="Filter split rules"
            value={status}
            onChange={setStatus}
            options={[
              { value: "all", label: "All" },
              { value: "active", label: "Active" },
              { value: "paused", label: "Paused" },
            ]}
          />
        </>
      }
      footer={<SectionFooter shown={rows.length} total={detail.split_rules.length} noun="split rules" />}
    >
      <ResponsiveTable
        variant="boxed"
        tableFrom="lg"
        caption="Split rules"
        rows={rows}
        rowKey={(r) => r.id}
        empty="No split rules match."
        minTableWidth="min-w-[760px]"
        columns={[
          { key: "name", header: "Rule Name", primary: true, cell: (r) => <p className="text-[#101828]">{r.name}</p> },
          {
            key: "dest",
            header: "Destination",
            className: "text-[#101828]",
            cell: (r) => `${r.destination_label} (${r.destination_type})`,
          },
          {
            key: "method",
            header: "Method",
            className: "whitespace-nowrap tabular-nums text-[#101828]",
            cell: (r) => formatRuleValue(r.allocation_method, r.allocation_value, "NGN"),
          },
          { key: "created", header: "Date Created", className: "whitespace-nowrap text-[#101828]", cell: (r) => formatDateBar(r.created_at) },
          {
            key: "alloc",
            header: "Allocated This Month",
            className: "whitespace-nowrap",
            cell: (r) => (
              <span className="font-semibold tabular-nums text-[#101828]">{formatMoney(r.allocated_this_month_minor, "NGN")}</span>
            ),
          },
        ]}
      />
    </DataSection>
  );
}

function WalletCard({ w }: { w: WalletOut }) {
  const tint = WALLET_TINT[w.accent_color] ?? WALLET_TINT.Green;
  const Icon = WALLET_ICON[w.category] ?? Wallet;
  const pct = w.progress_percent === null ? null : Math.max(0, Math.min(100, w.progress_percent));
  return (
    <div
      className="flex min-w-0 flex-col rounded-[20px] p-4 sm:p-5"
      style={{ backgroundImage: `linear-gradient(to bottom, ${tint.from}, ${tint.to})` }}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white"
            style={{ backgroundColor: tint.tile }}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm text-[#101828] [overflow-wrap:anywhere]">{w.name}</p>
            <p className="text-xs text-[#667085]">{w.category}</p>
          </div>
        </div>
        <p className="shrink-0 text-xl font-normal tabular-nums text-[#101828] sm:text-2xl">
          {formatMoney(w.available_balance_minor, w.currency)}
        </p>
      </div>

      <div className="mt-6 flex justify-between gap-2 text-xs text-[#101828]">
        <span>{w.target_amount_minor ? `Target: ${formatMoney(w.target_amount_minor, w.currency)}` : "No target"}</span>
        {pct !== null && <span>{pct}%</span>}
      </div>
      <div
        role="progressbar"
        aria-label={`${w.name} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct ?? undefined}
        className="relative mt-2 h-4 rounded-full bg-[#EFF3F0]"
      >
        {pct !== null && (
          <>
            <div className="striped-fill-dark h-full rounded-full" style={{ width: `${pct}%` }} />
            <span
              aria-hidden="true"
              className="absolute top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#D9D9D9] bg-white shadow-xs"
              style={{ left: `clamp(12px, ${pct}%, calc(100% - 12px))` }}
            />
          </>
        )}
      </div>

      <p className="mt-6 border-t border-black/5 pt-3 text-center text-xs text-[#475467]">
        Created: {formatShortDate(w.created_at).replace(",", "")}
      </p>
    </div>
  );
}

function WalletsTab({ detail }: { detail: AdminUserDetailOut }) {
  const [q, setQ] = useState("");
  const [dir, setDir] = useState<"all" | "in" | "out">("all");
  const walletTx = detail.transactions.filter(
    (t) => t.tx_type === "wallet_allocation" || t.tx_type === "wallet_to_salary",
  );
  const rows = walletTx.filter(
    (t) =>
      (dir === "all" ||
        (dir === "in" && t.tx_type === "wallet_allocation") ||
        (dir === "out" && t.tx_type === "wallet_to_salary")) &&
      matches(q, t.reference, t.destination_label, t.source_label, t.category_label),
  );
  const { page, pages, setPage, slice } = usePaged(rows, PAGE_SIZE, `${dir}|${q}`);
  return (
    <section className="min-w-0 space-y-4 rounded-3xl border border-[#EFF0F1] bg-white p-2 sm:p-3">
      {detail.wallets.length === 0 ? (
        <p className="rounded-2xl bg-[#F9F9F9] py-8 text-center text-xs text-[#667085]">No wallets yet.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {detail.wallets.map((w) => (
            <WalletCard key={w.id} w={w} />
          ))}
        </div>
      )}
      <div className="min-w-0 rounded-2xl bg-[#F9F9F9] p-2 sm:p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1 pt-1">
          <h2 className="text-base font-normal text-[#101828]">All Wallet Activity</h2>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <SearchPill value={q} onChange={setQ} label="Search wallet activity" />
            <SegmentedFilter
              label="Filter wallet activity"
              value={dir}
              onChange={setDir}
              options={[
                { value: "all", label: "All" },
                { value: "in", label: "Money in" },
                { value: "out", label: "Money out" },
              ]}
            />
          </div>
        </div>
        <ResponsiveTable
          variant="boxed"
        tableFrom="lg"
          caption="Wallet activity"
          rows={slice}
          rowKey={(t) => t.id}
          empty="No wallet activity yet."
          minTableWidth="min-w-[860px]"
          columns={transactionColumns()}
        />
        <div className="mt-3 px-1 pb-1">
          <SectionFooter shown={slice.length} total={rows.length} noun="activity entries" page={page} pages={pages} onPage={setPage} />
        </div>
      </div>
    </section>
  );
}

function BeneficiaryTab({ detail }: { detail: AdminUserDetailOut }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "paused">("all");
  const [viewing, setViewing] = useState<BeneficiaryOut | null>(null);
  const rows = detail.beneficiaries.filter(
    (b) =>
      (status === "all" || b.linked_rule?.status === status) &&
      matches(q, b.name, b.bank_name, b.category, b.account_name),
  );
  const next = nextSplitDate(detail.profile.expected_salary_day);
  return (
    <>
      <DataSection
        title="All Beneficiary"
        tools={
          <>
            <SearchPill value={q} onChange={setQ} label="Search beneficiaries" />
            <SegmentedFilter
              label="Filter beneficiaries by split rule status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "paused", label: "Paused" },
              ]}
            />
          </>
        }
        footer={<SectionFooter shown={rows.length} total={detail.beneficiaries.length} noun="beneficiaries" />}
      >
        <ResponsiveTable
          variant="boxed"
        tableFrom="lg"
          caption="Saved beneficiaries"
          rows={rows}
          rowKey={(b) => b.id}
          empty="No beneficiaries match."
          minTableWidth="min-w-[760px]"
          columns={[
            { key: "name", header: "Recipient / Entity", primary: true, cell: (b) => <p className="text-[#101828]">{b.name}</p> },
            { key: "bank", header: "Bank Name", className: "text-[#101828]", cell: (b) => b.bank_name },
            { key: "acct", header: "Account Number", className: "tabular-nums text-[#101828]", cell: (b) => b.masked_account_number },
            { key: "cat", header: "Category", cell: (b) => <CategoryChip>{b.category}</CategoryChip> },
            {
              key: "next",
              header: "Next split",
              className: "whitespace-nowrap font-semibold text-[#101828]",
              cell: (b) => (b.linked_rule?.status === "active" ? next : "—"),
            },
            {
              key: "action",
              header: "Action",
              align: "right",
              footer: true,
              cell: (b) => (
                <button
                  type="button"
                  onClick={() => setViewing(b)}
                  aria-label={`View ${b.name}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#101828] hover:bg-[#F2F4F7]"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                </button>
              ),
            },
          ]}
        />
      </DataSection>

      <Modal open={Boolean(viewing)} onClose={() => setViewing(null)} title={viewing?.name} subtitle="Beneficiary details">
        {viewing && (
          <dl className="space-y-3 text-sm">
            {[
              ["Account name", viewing.account_name],
              ["Bank", viewing.bank_name],
              ["Account number", viewing.masked_account_number],
              ["Category", viewing.category],
              ["Narration", viewing.narration || "—"],
              [
                "Split rule",
                viewing.linked_rule
                  ? `${viewing.linked_rule.name} · ${formatRuleValue(viewing.linked_rule.allocation_method, viewing.linked_rule.allocation_value, "NGN")} · ${viewing.linked_rule.status}`
                  : "Not linked",
              ],
              ["Total sent", formatMoneyExact(viewing.total_allocated_minor, "NGN")],
              ["Added", formatShortDate(viewing.created_at)],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b border-[#F1F1F1] pb-2 last:border-0">
                <dt className="shrink-0 text-[#667085]">{k}</dt>
                <dd className="min-w-0 text-right text-[#101828] [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </Modal>
    </>
  );
}

function Field({ label, children, big = false }: { label: string; children: ReactNode; big?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[#8C8C8C]">{label}:</dt>
      <dd
        className={`mt-0.5 text-[#101828] [overflow-wrap:anywhere] ${
          big ? "text-3xl font-normal tabular-nums sm:text-4xl" : "text-sm font-medium"
        }`}
      >
        {children}
      </dd>
    </div>
  );
}

function ProfileTab({ detail }: { detail: AdminUserDetailOut }) {
  const acct = detail.salary_account;
  const latestKyc = detail.kyc_verifications[0];
  const checklist = detail.kyc_verifications.flatMap((k) => [
    {
      key: `${k.id}-live`,
      title: "Biometric Selfie",
      status: k.liveness_status,
      submitted: k.submitted_at,
      by: k.provider_name,
    },
    {
      key: `${k.id}-id`,
      title: `${k.id_type.toUpperCase()} · ${k.masked_id_number}`,
      status: k.status,
      submitted: k.submitted_at,
      by: k.provider_name,
      failure: k.failure_reason,
    },
  ]);
  return (
    <section className="grid min-w-0 gap-3 rounded-3xl border border-[#EFF0F1] bg-white p-2 sm:p-3 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="min-w-0 space-y-3 rounded-2xl bg-[#F9F9F9] p-2 sm:p-3">
        <h2 className="px-1 pt-1 text-base font-normal text-[#101828]">Account Details</h2>
        <dl className="space-y-3 rounded-2xl border border-[#F1F1F1] bg-white p-4">
          <Field label="Account Number" big>
            {acct?.account_number_masked || "Not provisioned"}
          </Field>
          <Field label="Account Name">{acct?.account_name || "—"}</Field>
          <Field label="Bank Name">{acct?.bank_name || "—"}</Field>
        </dl>
        <h2 className="px-1 pt-1 text-base font-normal text-[#101828]">Other Details</h2>
        <dl className="space-y-3 rounded-2xl border border-[#F1F1F1] bg-white p-4">
          <Field label="Salary Amount">
            {detail.profile.monthly_salary_minor ? formatMoneyExact(detail.profile.monthly_salary_minor, "NGN") : "—"}
          </Field>
          <Field label="Phone Number">{detail.profile.masked_phone_number || "—"}</Field>
          <Field label="Government ID / BVN / NIN">{latestKyc?.masked_id_number || "—"}</Field>
        </dl>
      </div>

      <div className="min-w-0 self-start rounded-2xl bg-[#F9F9F9] p-2 sm:p-3">
        <h2 className="mb-3 px-1 pt-1 text-base font-normal text-[#101828]">KYC Verification Checklist:</h2>
        {checklist.length === 0 ? (
          <p className="rounded-2xl border border-[#F1F1F1] bg-white p-4 text-xs text-[#667085]">
            No KYC submission recorded yet.
          </p>
        ) : (
          <ul className="space-y-4 rounded-2xl border border-[#F1F1F1] bg-white p-4">
            {checklist.map((c) => (
              <li key={c.key} className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-[#101828] [overflow-wrap:anywhere]">{c.title}</p>
                  <p className="mt-0.5 text-xs text-[#8C8C8C]">Submitted: {formatIsoDay(c.submitted)}</p>
                  {"failure" in c && c.failure && <p className="mt-0.5 text-xs text-[#D92D20]">{c.failure}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                  <SoftBadge status={c.status} />
                  <span className="text-xs text-[#475467]">
                    by: <span className="capitalize">{c.by}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
