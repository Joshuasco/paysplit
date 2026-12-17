"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronRight,
  Copy,
  Check,
  Download,
  Play,
  Plus,
  Wallet as WalletIcon,
} from "lucide-react";
import { CustomerShell } from "@/components/layout/CustomerShell";
import { SetupChecklistModal } from "@/components/onboarding/SetupChecklistModal";
import { Modal } from "@/components/ui/Modal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError, downloadAuthorizedFile } from "@/lib/api";
import { formatMoney, formatRuleValue, formatShortDate, maskAccount } from "@/lib/format";
import type { DashboardOut, SplitPreviewOut, WalletCategory } from "@/lib/types";

export default function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [txTab, setTxTab] = useState<"all" | "wallet" | "beneficiary">("all");
  const [onboardingModalOpen, setOnboardingModalOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [accountDetailsOpen, setAccountDetailsOpen] = useState(false);
  const [copiedSa, setCopiedSa] = useState(false);

  // Create Wallet Modal
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [wName, setWName] = useState("");
  const [wCat, setWCat] = useState<WalletCategory>("Savings");
  const [wTarget, setWTarget] = useState("");
  const [wNoTarget, setWNoTarget] = useState(false);
  const [wColor, setWColor] = useState("Green");
  const [wError, setWError] = useState<string | null>(null);
  const [wBusy, setWBusy] = useState(false);

  // Run Now Preview & Confirm
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const { data: dash, isLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch<DashboardOut>("/dashboard"),
  });

  const { data: preview, refetch: refetchPreview } = useQuery({
    queryKey: ["run-now-preview"],
    queryFn: () => apiFetch<SplitPreviewOut>("/splits/run-now/preview"),
    enabled: runModalOpen && dash?.kyc_status === "approved",
  });

  const cur = dash?.currency || user?.default_currency || "NGN";
  const latestNotif = dash?.recent_notifications[0];

  const filteredTxs = (dash?.recent_transactions || []).filter((tx) => {
    if (txTab === "wallet") {
      return tx.tx_type === "wallet_allocation" || tx.tx_type === "wallet_to_salary";
    }
    if (txTab === "beneficiary") {
      return tx.tx_type === "beneficiary_transfer" || tx.tx_type === "refund_reversal";
    }
    return true;
  });

  const totalPartitionedMonth =
    (dash?.wallets_allocated_minor || 0) +
    (dash?.beneficiaries_allocated_minor || 0) +
    (dash?.salary_remaining_minor || 0);
  const walletDeg =
    totalPartitionedMonth > 0
      ? Math.round(((dash?.wallets_allocated_minor || 0) / totalPartitionedMonth) * 360)
      : 0;
  const benDeg =
    totalPartitionedMonth > 0
      ? Math.round(((dash?.beneficiaries_allocated_minor || 0) / totalPartitionedMonth) * 360)
      : 0;

  const handleCreateWallet = async (e: FormEvent) => {
    e.preventDefault();
    setWError(null);
    setWBusy(true);
    try {
      const targetMinor =
        !wNoTarget && wTarget.trim()
          ? Math.round(Number(wTarget.replace(/,/g, "")) * 100)
          : null;
      await apiFetch("/destinations/wallets", {
        method: "POST",
        body: {
          name: wName.trim(),
          category: wCat,
          target_amount_minor: targetMinor && targetMinor > 0 ? targetMinor : null,
          accent_color: wColor,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["wallets"] });
      setWName("");
      setWTarget("");
      setWalletModalOpen(false);
    } catch (err) {
      setWError(err instanceof ApiError ? err.detail : "Could not create wallet.");
    } finally {
      setWBusy(false);
    }
  };

  const handleRunNow = async () => {
    setRunError(null);
    setRunBusy(true);
    try {
      await apiFetch("/splits/run-now", {
        method: "POST",
        headers: { "Idempotency-Key": `manual-${Date.now()}` },
      });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      setRunModalOpen(false);
    } catch (err) {
      setRunError(err instanceof ApiError ? err.detail : "Could not execute split.");
    } finally {
      setRunBusy(false);
    }
  };

  const todayLabel = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  return (
    <CustomerShell>
      {/* Dark Navy Hero Header (WhatsApp #40 / #41) */}
      <section className="bg-[#06141E] pb-16 pt-8 text-white">
        <div className="mx-auto max-w-[1280px] px-4 md:px-8">
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div>
              <h1 className="text-2xl font-bold tracking-[-0.02em] sm:text-3xl">
                Good Afternoon, {user?.first_name}!
              </h1>
              <p className="mt-1 text-sm text-[#98A2B3]">{todayLabel}</p>
            </div>

            {/* Stacked Notification Highlight Card */}
            <div className="w-full max-w-md rounded-2xl border border-white/15 bg-gradient-to-r from-[#0F324A] to-[#0B2334] p-4 shadow-lg">
              <div className="flex items-center justify-between text-xs text-[#98A2B3]">
                <span className="font-semibold text-white">Notification</span>
                <Link href="/transactions" className="inline-flex items-center gap-0.5 text-[#70C4F8] hover:underline">
                  View <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
              <p className="mt-2 text-sm text-[#E4E7EC]">
                {latestNotif
                  ? latestNotif.body
                  : dash?.kyc_status === "approved"
                    ? "Your account is verified. Set up Wallets, Beneficiaries, and Split Rules."
                    : "Welcome to PaySplit! Complete KYC to unlock automated salary splitting."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {dash?.funds_available_for_split && (
                <button
                  type="button"
                  onClick={() => {
                    setRunError(null);
                    setRunModalOpen(true);
                    void refetchPreview();
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#0F9523] px-4 text-sm font-semibold text-white hover:bg-[#0c7b1d]"
                >
                  <Play className="h-4 w-4" aria-hidden="true" /> Run Now
                </button>
              )}
              <button
                type="button"
                onClick={() => void downloadAuthorizedFile("/transactions/statement.csv", "paysplit-statement.csv")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/20 bg-white/5 px-4 text-sm font-medium text-white hover:bg-white/10"
              >
                <Download className="h-4 w-4" aria-hidden="true" /> Export
              </button>
              <button
                type="button"
                onClick={() => {
                  if (dash?.kyc_status !== "approved") {
                    setOnboardingModalOpen(true);
                  } else {
                    setWalletModalOpen(true);
                  }
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-sm font-semibold text-white hover:bg-[#2986C4]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Create Wallet
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto -mt-10 max-w-[1280px] space-y-6 px-4 md:px-8">
        {/* Complete Onboarding Banner (WhatsApp #40) */}
        {dash && dash.onboarding_progress_percent < 100 && (
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#b6e0fc] bg-[#EBF6FE] p-4 shadow-xs sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-bold text-[#0F324A]">Complete Onboarding ({dash.onboarding_progress_percent}%)</p>
              <p className="text-xs text-[#344054]">
                {dash.kyc_status === "approved"
                  ? "Configure your salary baseline, Wallets, Recipients, and Split Rules to automate payouts."
                  : "Verify your identity to unlock salary splitting and get your dedicated virtual account."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOnboardingModalOpen(true)}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              Complete Onboarding <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* 4 KPI Summary Cards (WhatsApp #40 / #41) */}
        <section aria-label="Account summary metrics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-[#667085]">
              <span>Salary Account Balance</span>
              <Link href="/transactions" aria-label="View salary ledger" className="text-[#475467]">
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {isLoading ? "—" : formatMoney(dash?.salary_account_balance_minor || 0, cur)}
            </p>
            <div className="mt-2 flex items-center justify-between text-xs text-[#667085]">
              <span>{maskAccount(dash?.salary_account?.account_number)}</span>
              <button
                type="button"
                onClick={() => setAccountDetailsOpen(true)}
                className="font-semibold text-[#2986C4] hover:underline"
              >
                View Account Details
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-[#667085]">
              <span>Split Allocation</span>
              <Link href="/split-rules" aria-label="Manage split rules" className="text-[#475467]">
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {isLoading ? "—" : formatMoney(dash?.split_allocation_minor || 0, cur)}
            </p>
            <p className="mt-2 text-xs text-[#475467]">
              {dash?.active_split_rules_count || 0} Split rules ·{" "}
              <span className="font-semibold text-[#0f9523]">
                {dash?.allocation_percent_of_salary || 0}% of salary
              </span>
            </p>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-[#667085]">
              <span>Total in Wallets</span>
              <Link href="/destinations" aria-label="Manage wallets" className="text-[#475467]">
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
            <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
              {isLoading ? "—" : formatMoney(dash?.total_in_wallets_minor || 0, cur)}
            </p>
            <p className="mt-2 text-xs text-[#475467]">
              {dash?.active_wallets_count || 0} Active wallets · {dash?.target_wallets_count || 0} Target Wallets
            </p>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between text-xs font-medium text-[#667085]">
              <span>Expected Next Split Run</span>
              <Link href="/split-rules" aria-label="Next split date" className="text-[#475467]">
                <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
            <p className="mt-2 text-2xl font-bold text-[#101828]">
              {dash?.expected_next_split_date ? formatShortDate(dash.expected_next_split_date) : "—"}
            </p>
            <div className="mt-2 flex items-center justify-between text-xs">
              <span className="text-[#667085]">Fund Status</span>
              <StatusBadge
                status={dash?.funds_available_for_split ? "available" : "unavailable"}
                labelOverride={dash?.funds_available_for_split ? "Available" : "Unavailable"}
              />
            </div>
          </div>
        </section>

        {/* Cash Flow Chart + Salary Partition Donut */}
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#101828]">Salary Allocation & Split Cash Flow</h2>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#344054]">
                  {formatMoney(dash?.salary_received_this_month_minor || 0, cur)} received this month
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-[#475467]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#33A7F5]" /> Wallets
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#0F324A]" /> Beneficiaries
                </span>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-3 gap-4 border-t border-[#f2f4f7] pt-5">
              {[
                { label: "Wallets Allocated", val: dash?.wallets_allocated_minor || 0, color: "bg-[#33A7F5]" },
                { label: "Beneficiaries Sent", val: dash?.beneficiaries_allocated_minor || 0, color: "bg-[#0F324A]" },
                { label: "Salary Remainder", val: dash?.salary_remaining_minor || 0, color: "bg-[#D0D5DD]" },
              ].map((bar) => {
                const pct =
                  totalPartitionedMonth > 0
                    ? Math.max(8, Math.round((bar.val / totalPartitionedMonth) * 100))
                    : 8;
                return (
                  <div key={bar.label} className="space-y-2">
                    <div className="flex h-36 items-end rounded-xl bg-[#f8fafc] p-2">
                      <div
                        className={`w-full rounded-lg transition-all ${bar.color}`}
                        style={{ height: `${bar.val > 0 ? pct : 6}%` }}
                      />
                    </div>
                    <p className="text-xs font-medium text-[#667085]">{bar.label}</p>
                    <p className="text-sm font-bold tabular-nums text-[#101828]">
                      {formatMoney(bar.val, cur)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Salary Partition Donut Card */}
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101828]">Salary Partition</h2>
              <Link href="/split-rules" className="text-xs font-semibold text-[#2986C4] hover:underline">
                See rules &gt;
              </Link>
            </div>

            <div className="my-6 flex justify-center">
              <div
                className="relative flex h-44 w-44 items-center justify-center rounded-full"
                style={{
                  background:
                    totalPartitionedMonth > 0
                      ? `conic-gradient(#33A7F5 0deg ${walletDeg}deg, #0F324A ${walletDeg}deg ${walletDeg + benDeg}deg, #D0D5DD ${walletDeg + benDeg}deg 360deg)`
                      : "#E4E7EC",
                }}
              >
                <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-white text-center shadow-inner">
                  <span className="text-[11px] font-medium text-[#667085]">Salary Remaining</span>
                  <span className="mt-0.5 text-base font-bold tabular-nums text-[#101828]">
                    {formatMoney(dash?.salary_remaining_minor || 0, cur)}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-[#f2f4f7] pt-4 text-xs">
              <div>
                <p className="text-[#667085]">Wallets</p>
                <p className="mt-0.5 font-bold tabular-nums text-[#101828]">
                  {formatMoney(dash?.wallets_allocated_minor || 0, cur)}
                </p>
              </div>
              <div>
                <p className="text-[#667085]">Beneficiaries</p>
                <p className="mt-0.5 font-bold tabular-nums text-[#101828]">
                  {formatMoney(dash?.beneficiaries_allocated_minor || 0, cur)}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Recent Activity & Wallets Row */}
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs lg:col-span-8">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-[#101828]">Recent Activity & Splits</h2>
              <div className="flex items-center gap-1 rounded-xl border border-[#e4e4e4] p-1 text-xs font-medium">
                {[
                  { id: "all" as const, label: "All Transactions" },
                  { id: "wallet" as const, label: "Wallets" },
                  { id: "beneficiary" as const, label: "Beneficiaries" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTxTab(t.id)}
                    className={`rounded-lg px-3 py-1 ${
                      txTab === t.id ? "bg-[#EBF6FE] text-[#2986C4]" : "text-[#667085]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredTxs.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm font-semibold text-[#101828]">No activity yet</p>
                <p className="mt-1 text-xs text-[#667085]">Activities will be displayed here.</p>
              </div>
            ) : (
              <div tabIndex={0} role="region" aria-labelledby="recent-tx-caption" className="overflow-x-auto">
                <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                  <caption id="recent-tx-caption" className="visually-hidden">
                    Recent salary and split transactions
                  </caption>
                  <thead>
                    <tr className="border-b border-[#e4e4e4] text-[#667085]">
                      <th scope="col" className="py-2.5 font-medium">Destination / Source</th>
                      <th scope="col" className="py-2.5 font-medium">Category</th>
                      <th scope="col" className="py-2.5 font-medium">Date</th>
                      <th scope="col" className="py-2.5 font-medium">Status</th>
                      <th scope="col" className="py-2.5 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2f4f7]">
                    {filteredTxs.slice(0, 6).map((tx) => (
                      <tr key={tx.id} className="hover:bg-[#fafafa]">
                        <td className="py-3 font-medium text-[#101828]">{tx.destination_label}</td>
                        <td className="py-3 text-[#475467]">{tx.category_label}</td>
                        <td className="py-3 text-[#667085]">{formatShortDate(tx.created_at)}</td>
                        <td className="py-3"><StatusBadge status={tx.status} /></td>
                        <td className="py-3 text-right font-semibold tabular-nums text-[#101828]">
                          {formatMoney(tx.amount_minor, tx.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 border-t border-[#f2f4f7] pt-3 text-right">
              <Link href="/transactions" className="text-xs font-semibold text-[#2986C4] hover:underline">
                View Full Ledger &gt;
              </Link>
            </div>
          </div>

          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs lg:col-span-4">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#101828]">Wallets</h2>
              <Link href="/destinations" className="text-xs font-semibold text-[#2986C4] hover:underline">
                See all
              </Link>
            </div>

            {!dash || dash.wallets.length === 0 ? (
              <div className="py-10 text-center">
                <div className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#EBF6FE] text-[#33A7F5]">
                  <WalletIcon className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-semibold text-[#101828]">No wallet yet</p>
                <p className="mt-1 text-xs text-[#667085]">You have no wallet to display yet.</p>
                <button
                  type="button"
                  onClick={() => (dash?.kyc_status === "approved" ? setWalletModalOpen(true) : setOnboardingModalOpen(true))}
                  className="mt-4 inline-flex h-9 items-center gap-1 rounded-xl bg-[#33A7F5] px-4 text-xs font-semibold text-white hover:bg-[#2986C4]"
                >
                  Create Wallet
                </button>
              </div>
            ) : (
              <ul className="space-y-3">
                {dash.wallets.slice(0, 4).map((w) => (
                  <li key={w.id}>
                    <Link
                      href={`/destinations?wallet=${w.id}`}
                      className="flex items-center justify-between rounded-xl border border-[#e4e4e4] p-3 hover:border-[#33A7F5]"
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#101828]">{w.name}</p>
                        <p className="text-xs text-[#667085]">{w.category}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-sm font-bold tabular-nums text-[#101828]">
                        {formatMoney(w.available_balance_minor, w.currency)}
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#667085]" aria-hidden="true" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Onboarding Progress Popover Modal (WhatsApp #39 bottom) */}
      <Modal
        open={onboardingModalOpen}
        onClose={() => setOnboardingModalOpen(false)}
        title="Complete your account setup"
        subtitle="Verify your identity to unlock automated salary splitting and get your dedicated virtual account."
        maxWidthClass="max-w-[460px]"
      >
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-xl bg-[#EBF6FE]/60 p-3">
            <span className="text-sm font-semibold text-[#0F324A]">Progress</span>
            <span className="text-base font-bold text-[#2986C4]">
              {dash?.onboarding_progress_percent || 0}%
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#e4e4e4] p-3.5">
            <div>
              <p className="text-sm font-semibold text-[#101828]">Signup Account</p>
              <p className="text-xs text-[#667085]">Create & verify email OTP</p>
            </div>
            <StatusBadge status="completed" labelOverride="Done" />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#e4e4e4] p-3.5">
            <div>
              <p className="text-sm font-semibold text-[#101828]">Complete KYC</p>
              <p className="text-xs text-[#667085]">Verify using government ID & liveness</p>
            </div>
            {dash?.kyc_status === "approved" ? (
              <StatusBadge status="completed" labelOverride="Done" />
            ) : (
              <Link
                href="/kyc"
                onClick={() => setOnboardingModalOpen(false)}
                className="rounded-lg bg-[#33A7F5] px-3 py-1.5 text-xs font-semibold text-white"
              >
                Start
              </Link>
            )}
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#e4e4e4] p-3.5">
            <div>
              <p className="text-sm font-semibold text-[#101828]">Setup Checklist</p>
              <p className="text-xs text-[#667085]">Add salary source, wallets, recipients & rules</p>
            </div>
            <button
              type="button"
              disabled={dash?.kyc_status !== "approved"}
              onClick={() => {
                setOnboardingModalOpen(false);
                setSetupOpen(true);
              }}
              className="rounded-lg bg-[#33A7F5] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              Start
            </button>
          </div>
        </div>
      </Modal>

      {/* Account Details Modal */}
      <Modal
        open={accountDetailsOpen}
        onClose={() => setAccountDetailsOpen(false)}
        title="Salary Collection Account Details"
        maxWidthClass="max-w-[420px]"
      >
        <div className="space-y-3 rounded-xl bg-[#f5f7fa] p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-[#667085]">Account Number</p>
              <p className="text-xl font-bold tabular-nums text-[#101828]">
                {dash?.salary_account?.account_number || "Pending KYC Approval"}
              </p>
            </div>
            {dash?.salary_account?.account_number && (
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(dash.salary_account!.account_number!);
                  setCopiedSa(true);
                  setTimeout(() => setCopiedSa(false), 1800);
                }}
                aria-label="Copy account number"
                className="rounded-lg border border-[#d0d5dd] bg-white p-2 text-[#2986C4]"
              >
                {copiedSa ? <Check className="h-4 w-4 text-[#0f9523]" /> : <Copy className="h-4 w-4" />}
              </button>
            )}
          </div>
          <div>
            <p className="text-xs text-[#667085]">Account Name</p>
            <p className="text-sm font-semibold text-[#101828]">
              {dash?.salary_account?.account_name || `${user?.first_name} ${user?.last_name}`}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#667085]">Bank Name</p>
            <p className="text-sm font-semibold text-[#101828]">
              {dash?.salary_account?.bank_name || "Complete KYC to provision"}
            </p>
          </div>
        </div>
      </Modal>

      {/* Create New Wallet Modal (WhatsApp #15) */}
      <Modal
        open={walletModalOpen}
        onClose={() => setWalletModalOpen(false)}
        title="Create New Wallet"
        maxWidthClass="max-w-[480px]"
      >
        {wError && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {wError}
          </div>
        )}
        <form onSubmit={handleCreateWallet} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="dash-wname" className="mb-1 block text-sm font-medium text-[#344054]">
                Wallet Name *
              </label>
              <input
                id="dash-wname"
                required
                value={wName}
                onChange={(e) => setWName(e.target.value)}
                placeholder="e.g. Children school fees"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="dash-wcat" className="mb-1 block text-sm font-medium text-[#344054]">
                Select Category
              </label>
              <select
                id="dash-wcat"
                value={wCat}
                onChange={(e) => setWCat(e.target.value as WalletCategory)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {["Savings", "Emergency", "Rent", "Bills", "Education", "Travel", "Vacation", "Investment", "Other"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="dash-wtarget" className="mb-1 block text-sm font-medium text-[#344054]">
                Budget Target Amount ({cur})
              </label>
              <input
                id="dash-wtarget"
                type="text"
                inputMode="numeric"
                disabled={wNoTarget}
                value={wTarget}
                onChange={(e) => setWTarget(e.target.value)}
                placeholder="e.g. 1500000"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm disabled:bg-[#f5f5f5]"
              />
              <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-[#475467]">
                <input type="checkbox" checked={wNoTarget} onChange={(e) => setWNoTarget(e.target.checked)} />
                No Targeted Amount
              </label>
            </div>
            <div>
              <label htmlFor="dash-wcolor" className="mb-1 block text-sm font-medium text-[#344054]">
                Accent Color
              </label>
              <select
                id="dash-wcolor"
                value={wColor}
                onChange={(e) => setWColor(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {["Green", "Orange", "Purple", "Blue"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={wBusy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            {wBusy ? "Creating..." : "Save Wallet"}
          </button>
        </form>
      </Modal>

      {/* Run Split Now Preview Modal (FR-18) */}
      <Modal
        open={runModalOpen}
        onClose={() => setRunModalOpen(false)}
        title="Run Salary Split Now"
        subtitle="Preview priority-ordered allocations before execution."
        maxWidthClass="max-w-[540px]"
      >
        {runError && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {runError}
          </div>
        )}
        {preview ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 rounded-xl bg-[#f5f7fa] p-3.5 text-xs">
              <div>
                <p className="text-[#667085]">Available Funds</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-[#101828]">
                  {formatMoney(preview.available_salary_minor, preview.currency)}
                </p>
              </div>
              <div>
                <p className="text-[#667085]">To Allocate</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-[#2986C4]">
                  {formatMoney(preview.total_wallets_minor + preview.total_beneficiaries_minor, preview.currency)}
                </p>
              </div>
              <div>
                <p className="text-[#667085]">Remainder</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-[#0f9523]">
                  {formatMoney(preview.remaining_after_minor, preview.currency)}
                </p>
              </div>
            </div>

            <div className="max-h-60 space-y-2 overflow-y-auto">
              {preview.items.map((item, idx) => (
                <div key={item.rule_id || idx} className="flex items-center justify-between rounded-xl border border-[#e4e4e4] p-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#101828]">
                      #{item.priority} · {item.rule_name}
                    </p>
                    <p className="text-[#667085]">
                      {item.destination_label} ({formatRuleValue(item.allocation_method, item.allocation_value, preview.currency)})
                    </p>
                    {item.skip_reason && (
                      <p className="mt-0.5 text-[#d92d20]">{item.skip_reason}</p>
                    )}
                  </div>
                  <span className="font-bold tabular-nums text-[#101828]">
                    {formatMoney(item.allocated_amount_minor, preview.currency)}
                  </span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setRunModalOpen(false)}
                className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={runBusy}
                onClick={handleRunNow}
                className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
              >
                {runBusy ? "Executing..." : "Confirm & Run Split"}
              </button>
            </div>
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-[#667085]">Loading split preview...</p>
        )}
      </Modal>

      <SetupChecklistModal open={setupOpen} onClose={() => setSetupOpen(false)} />
    </CustomerShell>
  );
}
