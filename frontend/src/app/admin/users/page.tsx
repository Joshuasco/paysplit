"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Search } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Modal } from "@/components/ui/Modal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiFetch, ApiError } from "@/lib/api";
import { formatMoney, formatOrdinalDay, formatShortDate } from "@/lib/format";
import type { AdminOverviewOut, AdminUserSummaryOut } from "@/lib/types";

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
      await apiFetch(`/admin/users/${payUser.id}/pay-salary`, {
        method: "POST",
        scope: "admin",
        body: {
          amount_minor: minor,
          currency,
          sender_name: senderName.trim(),
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-users"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-overview"] }),
      ]);
      setSuccessMsg(
        `Credited ${currency} ${Number(amountMajor).toLocaleString()} to ${payUser.first_name} ${payUser.last_name} and triggered salary split.`,
      );
      setPayUser(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Salary pay-in failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 md:px-8">
        <div>
          <h1 className="text-2xl font-bold text-[#101828]">Users</h1>
          <p className="mt-1 text-xs text-[#667085]">Dashboard / Manage Users</p>
        </div>

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
            <p className="text-xs text-[#667085]">Total Users</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {overview?.total_users ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#667085]">Created Employees</p>
          </div>
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
            <p className="text-xs text-[#667085]">Verified Users</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {overview?.verified_users ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#0f9523]">KYC approved & provisioned</p>
          </div>
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
            <p className="text-xs text-[#667085]">Pending Verification</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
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

        <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#101828]">All Employee</h2>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#667085]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search employees"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name or email..."
                  className="h-9 rounded-xl border border-[#d0d5dd] pl-9 pr-3 text-xs"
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
            <div tabIndex={0} role="region" aria-labelledby="admin-users-caption" className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <caption id="admin-users-caption" className="visually-hidden">
                  Platform customers and salary pay-in eligibility
                </caption>
                <thead>
                  <tr className="border-b border-[#e4e4e4] text-[#667085]">
                    <th scope="col" className="py-2.5 font-medium">Employee</th>
                    <th scope="col" className="py-2.5 font-medium">Country</th>
                    <th scope="col" className="py-2.5 font-medium">Joined</th>
                    <th scope="col" className="py-2.5 font-medium">KYC Verification</th>
                    <th scope="col" className="py-2.5 font-medium">Salary Account</th>
                    <th scope="col" className="py-2.5 font-medium">Total Amount Paid</th>
                    <th scope="col" className="py-2.5 font-medium">Pay Date</th>
                    <th scope="col" className="py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2f4f7]">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#fafafa]">
                      <td className="py-3">
                        <p className="font-semibold text-[#101828]">{u.first_name} {u.last_name}</p>
                        <p className="text-[11px] text-[#667085]">{u.email}</p>
                      </td>
                      <td className="py-3 text-[#475467]">{u.country || "—"}</td>
                      <td className="py-3 text-[#667085]">{formatShortDate(u.created_at)}</td>
                      <td className="py-3"><StatusBadge status={u.kyc_status} /></td>
                      <td className="py-3">
                        <p className="font-medium text-[#101828]">{u.salary_bank_name || "Not provisioned"}</p>
                        <p className="text-[11px] tabular-nums text-[#667085]">
                          {u.salary_account_number_masked || "Pending KYC"}
                        </p>
                      </td>
                      <td className="py-3 font-semibold tabular-nums text-[#101828]">
                        {formatMoney(u.total_salary_paid_minor, "NGN")}
                      </td>
                      <td className="py-3 text-[#475467]">{formatOrdinalDay(u.expected_salary_day)}</td>
                      <td className="py-3 text-right">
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
                            title={
                              u.eligible_for_pay_in
                                ? "Initiate test salary payment"
                                : "Blocked: KYC approval and active Salary Account required"
                            }
                            onClick={() => {
                              setError(null);
                              setPayUser(u);
                              setAmountMajor(
                                u.monthly_salary_minor ? String(u.monthly_salary_minor / 100) : "500000",
                              );
                            }}
                            className="h-8 rounded-lg bg-[#33A7F5] px-3 text-xs font-semibold text-white hover:bg-[#2986C4] disabled:cursor-not-allowed disabled:bg-[#e4e7ec] disabled:text-[#667085]"
                          >
                            Pay salary
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Admin Pay Salary Modal (FR-32) */}
      <Modal
        open={Boolean(payUser)}
        onClose={() => setPayUser(null)}
        title="Initiate Test Salary Pay-In"
        subtitle={
          payUser
            ? `Credit ${payUser.first_name} ${payUser.last_name} (${payUser.salary_account_number_masked}) and trigger automated split execution.`
            : undefined
        }
        maxWidthClass="max-w-[440px]"
      >
        {error && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {error}
          </div>
        )}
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
            {busy ? "Processing Pay-In & Split..." : "Credit Salary & Run Split"}
          </button>
        </form>
      </Modal>
    </AdminShell>
  );
}
