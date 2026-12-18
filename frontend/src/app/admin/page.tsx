"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { ResponsiveTable } from "@/components/ui/ResponsiveTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/auth-context";
import { apiFetch } from "@/lib/api";
import { formatMoney, formatShortDate } from "@/lib/format";
import type { AdminOverviewOut } from "@/lib/types";

export default function AdminOverviewPage() {
  const { admin } = useAuth();

  const { data: overview, isLoading } = useQuery({
    queryKey: ["admin-overview"],
    queryFn: () => apiFetch<AdminOverviewOut>("/admin/overview", { scope: "admin" }),
  });

  const verificationRate =
    overview && overview.total_users > 0
      ? Math.round((overview.verified_users / overview.total_users) * 100)
      : 0;

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:py-8 md:px-8">
        <div>
          <h1 className="text-2xl font-bold text-[#101828]">
            Good Afternoon, {admin?.first_name}!
          </h1>
          <p className="mt-1 text-xs text-[#667085]">
            {new Date().toLocaleDateString("en-US", {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}
          </p>
        </div>

        {/* 4 KPI Cards (WhatsApp #6) */}
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Total Users</span>
              <Link href="/admin/users" aria-label="Manage all users"><ChevronRight className="h-4 w-4" /></Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {isLoading ? "—" : overview?.total_users ?? 0}
            </p>
            <p className="mt-2 text-xs text-[#667085]">
              {overview?.total_users ?? 0} Created Employees
            </p>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Verified Users</span>
              <Link href="/admin/users" aria-label="View verified users"><ChevronRight className="h-4 w-4" /></Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {isLoading ? "—" : overview?.verified_users ?? 0}
            </p>
            <p className="mt-2 text-xs font-medium text-[#0f9523]">
              {verificationRate}% verification rate
            </p>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Pending Verification</span>
              <Link href="/admin/users" aria-label="View pending verifications"><ChevronRight className="h-4 w-4" /></Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {isLoading ? "—" : overview?.pending_verification_users ?? 0}
            </p>
            <p className="mt-2 text-xs text-[#c25900]">Pending compliance ID review</p>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Total Salary Paid</span>
              <Link href="/admin/users" aria-label="View salary ledger"><ChevronRight className="h-4 w-4" /></Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828] [overflow-wrap:anywhere]">
              {isLoading ? "—" : formatMoney(overview?.total_salary_paid_minor || 0, "NGN")}
            </p>
            <p className="mt-2 text-xs text-[#667085]">
              Disbursed across {overview?.verified_users ?? 0} verified employees
            </p>
          </div>
        </section>

        {/* Recent Users & Recent Salary payment (WhatsApp #6) */}
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xs sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#101828]">Recent Users</h2>
              <Link href="/admin/users" className="text-xs font-semibold text-[#2986C4] hover:underline">
                View All &gt;
              </Link>
            </div>
            <ResponsiveTable
              caption="Recently registered users"
              tableFrom="sm"
              rows={(overview?.recent_users || []).slice(0, 6)}
              rowKey={(u) => u.id}
              empty={isLoading ? "Loading..." : "No users yet."}
              columns={[
                {
                  key: "employee",
                  header: "Employee",
                  primary: true,
                  className: "max-w-[220px]",
                  cell: (u) => (
                    <>
                      <p className="sm:truncate font-semibold text-[#101828] [overflow-wrap:anywhere]">
                        {u.first_name} {u.last_name}
                      </p>
                      <p className="sm:truncate text-[11px] text-[#667085] [overflow-wrap:anywhere]" title={u.email}>
                        {u.email}
                      </p>
                    </>
                  ),
                },
                { key: "joined", header: "Joined", className: "whitespace-nowrap text-[#667085]", cell: (u) => formatShortDate(u.created_at) },
                { key: "kyc", header: "Verification", cell: (u) => <StatusBadge status={u.kyc_status} /> },
                {
                  key: "action",
                  header: "Action",
                  align: "right",
                  footer: true,
                  cell: (u) => (
                    <Link
                      href={`/admin/users/${u.id}`}
                      aria-label={`Inspect ${u.first_name} ${u.last_name}`}
                      className="font-semibold text-[#2986C4] hover:underline"
                    >
                      Inspect
                    </Link>
                  ),
                },
              ]}
            />
          </div>

          <div className="min-w-0 rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xs sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#101828]">Recent Salary payment</h2>
              <Link href="/admin/users" className="text-xs font-semibold text-[#2986C4] hover:underline">
                View Full Ledger &gt;
              </Link>
            </div>
            <ResponsiveTable
              caption="Recent salary payments"
              tableFrom="sm"
              rows={(overview?.recent_salary_payments || []).slice(0, 6)}
              rowKey={(tx) => tx.id}
              empty={isLoading ? "Loading..." : "No salary payments yet."}
              columns={[
                {
                  key: "ref",
                  header: "Reference",
                  primary: true,
                  className: "max-w-[180px]",
                  cell: (tx) => (
                    <p className="sm:truncate font-mono font-semibold text-[#101828] [overflow-wrap:anywhere]" title={tx.reference}>
                      {tx.reference}
                    </p>
                  ),
                },
                { key: "source", header: "Source", className: "text-[#475467]", cell: (tx) => tx.source_label },
                { key: "status", header: "Status", cell: (tx) => <StatusBadge status={tx.status} /> },
                {
                  key: "amount",
                  header: "Amount",
                  align: "right",
                  className: "whitespace-nowrap font-bold tabular-nums text-[#101828]",
                  cell: (tx) => <span className="font-bold tabular-nums">{formatMoney(tx.amount_minor, tx.currency)}</span>,
                },
              ]}
            />
          </div>
        </section>
      </div>
    </AdminShell>
  );
}
