"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { ResponsiveTable } from "@/components/ui/ResponsiveTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiFetch } from "@/lib/api";
import { formatMoney, formatOrdinalDay, formatRuleValue, formatShortDate } from "@/lib/format";
import type { AdminUserDetailOut } from "@/lib/types";

export default function AdminUserDetailPage() {
  const params = useParams<{ id: string }>();
  const userId = params.id;
  const [tab, setTab] = useState<"transactions" | "split" | "wallets" | "beneficiary" | "profile">(
    "transactions",
  );

  const { data: detail, isLoading } = useQuery({
    queryKey: ["admin-user-detail", userId],
    queryFn: () => apiFetch<AdminUserDetailOut>(`/admin/users/${userId}`, { scope: "admin" }),
  });

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:py-8 md:px-8">
        <div>
          <Link
            href="/admin/users"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2986C4] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to Manage Users
          </Link>
        </div>

        {isLoading || !detail ? (
          <div className="h-64 animate-pulse rounded-2xl border border-[#e4e4e4] bg-white" />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e4e4e4] bg-white p-4 sm:p-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-bold text-[#101828]">
                    {detail.profile.first_name} {detail.profile.last_name}
                  </h1>
                  <StatusBadge status={detail.profile.kyc_status} />
                </div>
                <p className="mt-1 text-xs text-[#667085] [overflow-wrap:anywhere]">
                  {detail.profile.email} · Country: {detail.profile.country || "—"}
                </p>
              </div>
              <div className="text-xs sm:text-right">
                <p className="text-[#667085]">Total Salary Paid</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums text-[#101828]">
                  {formatMoney(detail.summary.total_salary_paid_minor, "NGN")}
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Active Wallets</p>
                <p className="mt-2 text-2xl font-bold">{detail.wallets.length}</p>
              </div>
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Saved Beneficiaries</p>
                <p className="mt-2 text-2xl font-bold">{detail.beneficiaries.length}</p>
              </div>
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Active Split Rules</p>
                <p className="mt-2 text-2xl font-bold">
                  {detail.split_rules.filter((r) => r.status === "active").length}
                </p>
              </div>
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Expected Salary Date</p>
                <p className="mt-2 text-lg font-bold">
                  {formatOrdinalDay(detail.profile.expected_salary_day)}
                </p>
              </div>
            </div>

            {/* 5 Tabs (WhatsApp #2, #3, #4, #8) */}
            <div
              role="group"
              aria-label="User details sections"
              className="flex gap-1 overflow-x-auto rounded-xl border border-[#e4e4e4] bg-white p-1 text-xs font-medium [scrollbar-width:none]"
            >
              {[
                { id: "transactions" as const, label: "Transactions" },
                { id: "split" as const, label: "Split" },
                { id: "wallets" as const, label: "Wallets" },
                { id: "beneficiary" as const, label: "Beneficiary" },
                { id: "profile" as const, label: "Profile & Verification" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-2 ${
                    tab === t.id ? "bg-[#EBF6FE] font-semibold text-[#2986C4]" : "text-[#667085]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="min-w-0 rounded-2xl border border-[#e4e4e4] bg-white p-4 sm:p-6">
              {tab === "transactions" && (
                <ResponsiveTable
                  caption="Transactions"
                  rows={detail.transactions}
                  rowKey={(t) => t.id}
                  empty="No transactions yet."
                  minTableWidth="min-w-[640px]"
                  columns={[
                    {
                      key: "ref",
                      header: "Reference",
                      primary: true,
                      className: "max-w-[200px]",
                      cell: (t) => (
                        <p className="md:truncate font-mono font-semibold text-[#101828] [overflow-wrap:anywhere]" title={t.reference}>
                          {t.reference}
                        </p>
                      ),
                    },
                    { key: "dest", header: "Destination", className: "text-[#475467]", cell: (t) => t.destination_label },
                    { key: "cat", header: "Category", className: "text-[#667085]", cell: (t) => t.category_label },
                    { key: "date", header: "Date", className: "whitespace-nowrap text-[#667085]", cell: (t) => formatShortDate(t.created_at) },
                    { key: "status", header: "Status", cell: (t) => <StatusBadge status={t.status} /> },
                    {
                      key: "amount",
                      header: "Amount",
                      align: "right",
                      className: "whitespace-nowrap",
                      cell: (t) => <span className="font-semibold tabular-nums text-[#101828]">{formatMoney(t.amount_minor, t.currency)}</span>,
                    },
                  ]}
                />
              )}

              {tab === "split" && (
                <ResponsiveTable
                  caption="Split rules"
                  rows={detail.split_rules}
                  rowKey={(r) => r.id}
                  empty="No split rules yet."
                  columns={[
                    {
                      key: "name",
                      header: "Rule Name",
                      primary: true,
                      cell: (r) => (
                        <p className="font-semibold text-[#101828]">
                          <span className="mr-1.5 font-bold text-[#2986C4]">#{r.priority}</span>
                          {r.name}
                        </p>
                      ),
                    },
                    { key: "dest", header: "Destination", className: "text-[#475467]", cell: (r) => r.destination_label },
                    {
                      key: "alloc",
                      header: "Allocation",
                      className: "whitespace-nowrap tabular-nums",
                      cell: (r) => formatRuleValue(r.allocation_method, r.allocation_value, "NGN"),
                    },
                    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
                  ]}
                />
              )}

              {tab === "wallets" && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {detail.wallets.length === 0 && <p className="text-xs text-[#667085]">No wallets yet.</p>}
                  {detail.wallets.map((w) => (
                    <div key={w.id} className="rounded-xl border border-[#e4e4e4] p-4">
                      <p className="text-sm font-bold text-[#101828]">{w.name}</p>
                      <p className="text-xs text-[#667085]">{w.category}</p>
                      <p className="mt-2 text-lg font-bold tabular-nums text-[#101828]">
                        {formatMoney(w.available_balance_minor, w.currency)}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {tab === "beneficiary" && (
                <ResponsiveTable
                  caption="Saved beneficiaries"
                  rows={detail.beneficiaries}
                  rowKey={(b) => b.id}
                  empty="No beneficiaries yet."
                  columns={[
                    { key: "name", header: "Recipient", primary: true, cell: (b) => <p className="font-semibold text-[#101828]">{b.name}</p> },
                    { key: "bank", header: "Bank Name", className: "text-[#475467]", cell: (b) => b.bank_name },
                    { key: "acct", header: "Account Number (Masked)", className: "tabular-nums", cell: (b) => b.masked_account_number },
                    { key: "cat", header: "Category", className: "text-[#667085]", cell: (b) => b.category },
                  ]}
                />
              )}

              {tab === "profile" && (
                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-3 text-xs">
                    <h2 className="text-sm font-bold text-[#101828]">Account & Masked Identity Details</h2>
                    <p><span className="text-[#667085]">Salary Account:</span> {detail.salary_account?.account_number_masked || "Not provisioned"}</p>
                    <p><span className="text-[#667085]">Bank:</span> {detail.salary_account?.bank_name || "—"}</p>
                    <p><span className="text-[#667085]">Phone Number:</span> {detail.profile.masked_phone_number || "—"}</p>
                    <p><span className="text-[#667085]">Employer:</span> {detail.profile.employer_name || "—"}</p>
                  </div>

                  <div className="space-y-3">
                    <h2 className="text-sm font-bold text-[#101828]">KYC Verification Checklist</h2>
                    {detail.kyc_verifications.length === 0 ? (
                      <p className="text-xs text-[#667085]">No KYC submission recorded yet.</p>
                    ) : (
                      detail.kyc_verifications.map((k) => (
                        <div key={k.id} className="rounded-xl border border-[#e4e4e4] p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="min-w-0 font-semibold uppercase text-[#101828] [overflow-wrap:anywhere]">
                              {k.id_type} ({k.provider_name}) · {k.masked_id_number}
                            </span>
                            <StatusBadge status={k.status} />
                          </div>
                          <p className="mt-1 text-[#667085]">
                            Liveness: {k.liveness_status} · Submitted {formatShortDate(k.submitted_at)}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </AdminShell>
  );
}
