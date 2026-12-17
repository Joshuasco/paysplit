"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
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
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 md:px-8">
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
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Total Users</span>
              <Link href="/admin/users" aria-label="Manage all users"><ChevronRight className="h-4 w-4" /></Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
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
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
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
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {isLoading ? "—" : overview?.pending_verification_users ?? 0}
            </p>
            <p className="mt-2 text-xs text-[#c25900]">Pending compliance ID review</p>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-[#667085]">
              <span>Total Salary Paid</span>
              <Link href="/admin/users" aria-label="View salary ledger"><ChevronRight className="h-4 w-4" /></Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {isLoading ? "—" : formatMoney(overview?.total_salary_paid_minor || 0, "NGN")}
            </p>
            <p className="mt-2 text-xs text-[#667085]">
              Disbursed across {overview?.verified_users ?? 0} verified employees
            </p>
          </div>
        </section>

        {/* Recent Users & Recent Salary payment (WhatsApp #6) */}
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101828]">Recent Users</h2>
              <Link href="/admin/users" className="text-xs font-semibold text-[#2986C4] hover:underline">
                View All &gt;
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e4e4e4] text-[#667085]">
                    <th scope="col" className="py-2 font-medium">Employee</th>
                    <th scope="col" className="py-2 font-medium">Joined</th>
                    <th scope="col" className="py-2 font-medium">Verification</th>
                    <th scope="col" className="py-2 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2f4f7]">
                  {(overview?.recent_users || []).slice(0, 6).map((u) => (
                    <tr key={u.id}>
                      <td className="py-3">
                        <p className="font-semibold text-[#101828]">
                          {u.first_name} {u.last_name}
                        </p>
                        <p className="text-[11px] text-[#667085]">{u.email}</p>
                      </td>
                      <td className="py-3 text-[#667085]">{formatShortDate(u.created_at)}</td>
                      <td className="py-3"><StatusBadge status={u.kyc_status} /></td>
                      <td className="py-3 text-right">
                        <Link
                          href={`/admin/users/${u.id}`}
                          className="font-semibold text-[#2986C4] hover:underline"
                        >
                          Inspect
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101828]">Recent Salary payment</h2>
              <Link href="/admin/users" className="text-xs font-semibold text-[#2986C4] hover:underline">
                View Full Ledger &gt;
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e4e4e4] text-[#667085]">
                    <th scope="col" className="py-2 font-medium">Reference</th>
                    <th scope="col" className="py-2 font-medium">Source</th>
                    <th scope="col" className="py-2 font-medium">Status</th>
                    <th scope="col" className="py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2f4f7]">
                  {(overview?.recent_salary_payments || []).slice(0, 6).map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-3 font-mono font-semibold text-[#101828]">{tx.reference}</td>
                      <td className="py-3 text-[#475467]">{tx.source_label}</td>
                      <td className="py-3"><StatusBadge status={tx.status} /></td>
                      <td className="py-3 text-right font-bold tabular-nums text-[#101828]">
                        {formatMoney(tx.amount_minor, tx.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </AdminShell>
  );
}
