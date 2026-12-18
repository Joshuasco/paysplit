"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Search } from "lucide-react";
import { AdminPageHeading } from "@/components/admin/AdminSection";
import { AdminShell } from "@/components/layout/AdminShell";
import { Modal } from "@/components/ui/Modal";
import { ResponsiveTable } from "@/components/ui/ResponsiveTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiFetch, ApiError } from "@/lib/api";
import { formatMoney, formatOrdinalDay, formatShortDate } from "@/lib/format";
import type { AdminOverviewOut, AdminPayInOut, AdminUserSummaryOut } from "@/lib/types";

export default function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<"all" | "verified" | "unverified">("all");
  const [search, setSearch] = useState("");

  // Pay Salary Modal (FR-32)
  const [payUser, setPayUser] = useState<AdminUserSummaryOut | null>(null);
  const [amountMajor, setAmountMajor] = useState("500000");
  const [senderName, setSenderName] = useState("Talent Nation Payroll (Test)");
  const [currency, setCurrency] = useState<"NGN" | "USD" | "GHS" | "KES" | "ZAR">("NGN");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  // Open test pay-in: the admin sends the money with the provider's bank simulator, and the
  // signed webhook confirms it. Poll until it leaves "awaiting_payment".
  const [payInId, setPayInId] = useState<string | null>(null);

  const { data: payIn } = useQuery({
    queryKey: ["admin-payin", payInId],
    enabled: Boolean(payInId),
    queryFn: () => apiFetch<AdminPayInOut>(`/admin/pay-ins/${payInId}`, { scope: "admin" }),
    refetchInterval: (query) =>
      query.state.data && query.state.data.status !== "awaiting_payment" ? false : 4000,
  });

  useEffect(() => {
    if (payIn?.status === "confirmed") {
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    }
  }, [payIn?.status, queryClient]);

  const closePayModal = () => {
    if (payIn?.status === "confirmed" && payUser) {
      setSuccessMsg(
        `Test pay-in of ${formatMoney(payIn.received_amount_minor ?? payIn.expected_amount_minor, payIn.currency)} received for ${payUser.first_name} ${payUser.last_name}; salary split ran.`,
      );
    }
    setPayUser(null);
    setPayInId(null);
    setError(null);
  };

  const handleCancelPayIn = async () => {
    if (!payInId) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/admin/pay-ins/${payInId}/cancel`, { method: "POST", scope: "admin" });
      await queryClient.invalidateQueries({ queryKey: ["admin-payin", payInId] });
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not cancel the pay-in.");
    } finally {
      setBusy(false);
    }
  };

  const { data: overview } = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => apiFetch<AdminOverviewOut>("/admin/overview", { scope: "admin" }),
  });

  const { data: users = [], isLoading } = useQuery({
    queryKey: ["admin-users", filter, search],
    queryFn: () => {
      const qs = new URLSearchParams({ filter_status: filter, limit: "100" });
      if (search.trim()) qs.set("search", search.trim());
      return apiFetch<AdminUserSummaryOut[]>(`/admin/users?${qs.toString()}`, {
        scope: "admin",
      });
    },
  });

  const handlePaySalary = async (e: FormEvent) => {
    e.preventDefault();
    if (!payUser) return;
    setError(null);
    setBusy(true);
    try {
      const minor = Math.round(Number(amountMajor.replace(/,/g, "")) * 100);
      const created = await apiFetch<AdminPayInOut>(`/admin/users/${payUser.id}/pay-salary`, {
        method: "POST",
        scope: "admin",
        body: {
          amount_minor: minor,
          currency,
          sender_name: senderName.trim(),
        },
      });
      queryClient.setQueryData(["admin-payin", created.id], created);
      setPayInId(created.id);
      setSuccessMsg(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not open the test pay-in.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:py-8 md:px-8">
        <AdminPageHeading title="Users" crumbs={[{ label: "Dashboard", href: "/admin" }, { label: "Manage Users" }]} />

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
            <p className="text-xs text-[#667085]">Total Users</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {overview?.total_users ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#667085]">Created Employees</p>
          </div>
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
            <p className="text-xs text-[#667085]">Verified Users</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {overview?.verified_users ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#0f9523]">KYC approved & provisioned</p>
          </div>
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
            <p className="text-xs text-[#667085]">Pending Verification</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {overview?.pending_verification_users ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#c25900]">Pending compliance ID review</p>
          </div>
        </section>

        {successMsg && (
          <div role="status" className="rounded-xl border border-[#bbf0cc] bg-[#eafaf0] px-4 py-3 text-sm text-[#0f9523]">
            {successMsg}
          </div>
        )}

        <section className="min-w-0 rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xs sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#101828]">All Employee</h2>
            <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
              <div className="relative w-full sm:w-auto">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#667085]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search employees"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name or email..."
                  className="h-9 w-full rounded-xl border border-[#d0d5dd] pl-9 pr-3 text-xs sm:w-56"
                />
              </div>
              <div className="inline-flex rounded-xl border border-[#e4e4e4] p-1 text-xs">
                {(["all", "verified", "unverified"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFilter(f)}
                    className={`rounded-lg px-3 py-1 capitalize ${
                      filter === f ? "bg-[#EBF6FE] font-semibold text-[#2986C4]" : "text-[#667085]"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="h-44 animate-pulse rounded-xl bg-[#f5f5f5]" />
          ) : (
            <ResponsiveTable
              caption="Platform customers and salary pay-in eligibility"
              tableFrom="lg"
              minTableWidth="min-w-[900px]"
              rows={users}
              rowKey={(u) => u.id}
              empty={search ? `No employee matches "${search}".` : "No employees yet."}
              columns={[
                {
                  key: "employee",
                  header: "Employee",
                  primary: true,
                  className: "max-w-[240px]",
                  cell: (u) => (
                    <>
                      <p className="lg:truncate font-semibold text-[#101828] [overflow-wrap:anywhere]">{u.first_name} {u.last_name}</p>
                      <p className="lg:truncate text-[11px] text-[#667085] [overflow-wrap:anywhere]" title={u.email}>
                        {u.email}
                      </p>
                    </>
                  ),
                },
                { key: "country", header: "Country", className: "text-[#475467]", cell: (u) => u.country || "—" },
                { key: "joined", header: "Joined", className: "whitespace-nowrap text-[#667085]", cell: (u) => formatShortDate(u.created_at) },
                { key: "kyc", header: "KYC Verification", cell: (u) => <StatusBadge status={u.kyc_status} /> },
                {
                  key: "account",
                  header: "Salary Account",
                  cell: (u) => (
                    <>
                      <p className="font-medium text-[#101828]">{u.salary_bank_name || "Not provisioned"}</p>
                      <p className="text-[11px] tabular-nums text-[#667085]">{u.salary_account_number_masked || "Pending KYC"}</p>
                    </>
                  ),
                },
                {
                  key: "paid",
                  header: "Total Amount Paid",
                  className: "whitespace-nowrap",
                  cell: (u) => <span className="font-semibold tabular-nums text-[#101828]">{formatMoney(u.total_salary_paid_minor, "NGN")}</span>,
                },
                { key: "payday", header: "Pay Date", className: "whitespace-nowrap text-[#475467]", cell: (u) => formatOrdinalDay(u.expected_salary_day) },
                {
                  key: "action",
                  header: "Action",
                  align: "right",
                  footer: true,
                  cell: (u) => (
                    <div className="inline-flex items-center gap-2">
                      <Link
                        href={`/admin/users/${u.id}`}
                        aria-label={`Inspect ${u.first_name} ${u.last_name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#e4e4e4] text-[#475467] hover:bg-[#f5f5f5]"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                      <button
                        type="button"
                        disabled={!u.eligible_for_pay_in}
                        aria-label={`Pay salary to ${u.first_name} ${u.last_name}`}
                        title={
                          u.eligible_for_pay_in
                            ? "Initiate test salary payment"
                            : "Blocked: KYC approval and active Salary Account required"
                        }
                        onClick={() => {
                          setError(null);
                          setPayUser(u);
                          setAmountMajor(u.monthly_salary_minor ? String(u.monthly_salary_minor / 100) : "500000");
                        }}
                        className="h-8 whitespace-nowrap rounded-lg bg-[#33A7F5] px-3 text-xs font-semibold text-white hover:bg-[#2986C4] disabled:cursor-not-allowed disabled:bg-[#e4e7ec] disabled:text-[#667085]"
                      >
                        Pay salary
                      </button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </section>
      </div>

      {/* Admin Pay Salary Modal (FR-32) */}
      <Modal
        open={Boolean(payUser)}
        onClose={closePayModal}
        title="Initiate Test Salary Pay-In"
        subtitle={
          payUser
            ? payIn
              ? `Test pay-in for ${payUser.first_name} ${payUser.last_name}.`
              : `Send a test salary to ${payUser.first_name} ${payUser.last_name} (${payUser.salary_account_number_masked}). The split runs when the provider confirms the credit.`
            : undefined
        }
        maxWidthClass="max-w-[440px]"
      >
        {error && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {error}
          </div>
        )}
        {payIn ? (
          <PayInStatusPanel payIn={payIn} busy={busy} onCancel={handleCancelPayIn} onClose={closePayModal} />
        ) : (
        <form onSubmit={handlePaySalary} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label htmlFor="pay-amt" className="mb-1 block text-xs font-medium text-[#344054]">
                Salary Amount *
              </label>
              <input
                id="pay-amt"
                required
                inputMode="numeric"
                value={amountMajor}
                onChange={(e) => setAmountMajor(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="pay-cur" className="mb-1 block text-xs font-medium text-[#344054]">
                Currency
              </label>
              <select
                id="pay-cur"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as typeof currency)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-2.5 text-sm"
              >
                {["NGN", "USD", "GHS", "KES", "ZAR"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="pay-sender" className="mb-1 block text-xs font-medium text-[#344054]">
              Sender / Employer Narration
            </label>
            <input
              id="pay-sender"
              required
              value={senderName}
              onChange={(e) => setSenderName(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
          >
            {busy ? "Opening test pay-in..." : "Continue"}
          </button>
        </form>
        )}
      </Modal>
    </AdminShell>
  );
}

function PayInStatusPanel({
  payIn,
  busy,
  onCancel,
  onClose,
}: {
  payIn: AdminPayInOut;
  busy: boolean;
  onCancel: () => void;
  onClose: () => void;
}) {
  const execution = payIn.split_execution;
  const row = (label: string, value: string | null | undefined) => (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-[#667085]">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-[#101828] tabular-nums [overflow-wrap:anywhere]">{value || "—"}</dd>
    </div>
  );

  if (payIn.status === "awaiting_payment") {
    return (
      <div className="space-y-4">
        <p className="text-sm text-[#475467]">
          Transfer this amount to the account below using the provider&apos;s sandbox bank simulator.
          This window updates when the provider confirms the credit.
        </p>
        <dl className="divide-y divide-[#f2f4f7] rounded-xl border border-[#e4e4e4] px-4 py-2">
          {row("Amount", formatMoney(payIn.expected_amount_minor, payIn.currency))}
          {row("Account number", payIn.salary_account?.account_number)}
          {row("Account name", payIn.salary_account?.account_name)}
          {row("Bank", payIn.salary_account?.bank_name)}
          {row("Expires", formatShortDate(payIn.expires_at))}
        </dl>
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-xs text-[#667085]">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#f79009]" aria-hidden />
          Waiting for payment…
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          {payIn.simulator_url && (
            <a
              href={payIn.simulator_url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 flex-1 items-center justify-center rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              Open bank simulator
            </a>
          )}
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-11 flex-1 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f9fafb] disabled:opacity-60"
          >
            {busy ? "Cancelling..." : "Cancel pay-in"}
          </button>
        </div>
      </div>
    );
  }

  if (payIn.status === "confirmed") {
    return (
      <div className="space-y-4">
        <div role="status" className="rounded-xl border border-[#abefc6] bg-[#ecfdf3] px-3 py-2 text-sm text-[#067647]">
          Test pay-in received. The salary split ran.
        </div>
        <dl className="divide-y divide-[#f2f4f7] rounded-xl border border-[#e4e4e4] px-4 py-2">
          {row("Received", formatMoney(payIn.received_amount_minor ?? 0, payIn.currency))}
          {row("Provider reference", payIn.provider_payment_reference)}
          {execution && row("Split reference", execution.reference)}
          {execution && row("Split status", execution.status.replace(/_/g, " "))}
          {execution && row("Remaining salary", formatMoney(execution.remaining_salary_minor, execution.currency))}
        </dl>
        {execution && execution.items.length > 0 && (
          <ul className="space-y-1.5">
            {execution.items.map((item, i) => (
              <li key={`${item.rule_id ?? i}`} className="flex justify-between gap-3 text-sm">
                <span className="lg:truncate text-[#344054] [overflow-wrap:anywhere]">
                  {item.rule_name} <span className="text-[#667085]">→ {item.destination_label}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[#101828]">
                  {item.status.startsWith("skipped") ? "Skipped" : formatMoney(item.allocated_amount_minor, execution.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          onClick={onClose}
          className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
        >
          Done
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p role="status" className="rounded-xl border border-[#e4e4e4] bg-[#f9fafb] px-3 py-2 text-sm text-[#475467]">
        {payIn.status === "expired"
          ? "This test pay-in expired before any payment arrived."
          : "This test pay-in was cancelled."}
      </p>
      <button
        type="button"
        onClick={onClose}
        className="h-11 w-full rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f9fafb]"
      >
        Close
      </button>
    </div>
  );
}
