"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  Edit3,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet as WalletIcon,
} from "lucide-react";
import { CustomerShell } from "@/components/layout/CustomerShell";
import { Modal } from "@/components/ui/Modal";
import { BankCombobox } from "@/components/ui/BankCombobox";
import { useAccountLookup, usePrefillFromLookup } from "@/lib/use-account-lookup";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { formatMoney, formatRuleValue, formatShortDate } from "@/lib/format";
import type {
  BankInfo,
  BeneficiaryCategory,
  BeneficiaryOut,
  TransactionOut,
  WalletCategory,
  WalletOut,
} from "@/lib/types";

const ACCENT_STYLES: Record<string, { bg: string; bar: string; text: string }> = {
  Green: { bg: "bg-[#eafaf0]", bar: "bg-[#34C759]", text: "text-[#0f9523]" },
  Orange: { bg: "bg-[#fff6ed]", bar: "bg-[#FF9538]", text: "text-[#c25900]" },
  Purple: { bg: "bg-[#f4ebff]", bar: "bg-[#9E77ED]", text: "text-[#6941C6]" },
  Blue: { bg: "bg-[#EBF6FE]", bar: "bg-[#33A7F5]", text: "text-[#2986C4]" },
};

function DestinationsContent() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [tab, setTab] = useState<"wallets" | "beneficiaries">("wallets");
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(
    searchParams.get("wallet"),
  );
  const [selectedBenId, setSelectedBenId] = useState<string | null>(
    searchParams.get("beneficiary"),
  );
  const [search, setSearch] = useState("");
  const [walletTxFilter, setWalletTxFilter] = useState<"all" | "allocated" | "moved">("all");

  // Modals
  const [createWalletOpen, setCreateWalletOpen] = useState(false);
  const [editWalletOpen, setEditWalletOpen] = useState(false);
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [addBenOpen, setAddBenOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Wallet Form
  const [wName, setWName] = useState("");
  const [wCat, setWCat] = useState<WalletCategory>("Savings");
  const [wTarget, setWTarget] = useState("");
  const [wNoTarget, setWNoTarget] = useState(false);
  const [wColor, setWColor] = useState("Green");
  const [moveAmount, setMoveAmount] = useState("");

  // Beneficiary Form
  const [bLabel, setBLabel] = useState("");
  const [bCat, setBCat] = useState<BeneficiaryCategory>("Family");
  const [bBankCode, setBBankCode] = useState("");
  const [bAcctNumber, setBAcctNumber] = useState("");
  const [bNarration, setBNarration] = useState("");

  const isVerified = user?.kyc_status === "approved";

  const { data: wallets = [], isLoading: loadingWallets } = useQuery({
    queryKey: ["wallets"],
    queryFn: () => apiFetch<WalletOut[]>("/destinations/wallets"),
    enabled: isVerified,
  });

  const { data: beneficiaries = [], isLoading: loadingBens } = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () => apiFetch<BeneficiaryOut[]>("/destinations/beneficiaries"),
    enabled: isVerified,
  });

  const { data: banks = [] } = useQuery({
    queryKey: ["banks"],
    queryFn: () => apiFetch<BankInfo[]>("/destinations/banks"),
    enabled: isVerified && addBenOpen,
  });

  const { data: transactions = [] } = useQuery({
    queryKey: ["dest-transactions", selectedWalletId, selectedBenId],
    queryFn: () => {
      if (selectedWalletId) return apiFetch<TransactionOut[]>(`/transactions?wallet_id=${selectedWalletId}`);
      if (selectedBenId) return apiFetch<TransactionOut[]>(`/transactions?beneficiary_id=${selectedBenId}`);
      return apiFetch<TransactionOut[]>("/transactions?destination_filter=wallet&limit=20");
    },
    enabled: Boolean(user),
  });

  const acctLookup = useAccountLookup(bBankCode, bAcctNumber, isVerified && addBenOpen);
  const bResolvedName = acctLookup.name;
  usePrefillFromLookup(bResolvedName, setBLabel);

  const activeWallet = wallets.find((w) => w.id === selectedWalletId) || null;
  const activeBen = beneficiaries.find((b) => b.id === selectedBenId) || null;

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["wallets"] }),
      queryClient.invalidateQueries({ queryKey: ["beneficiaries"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["dest-transactions"] }),
    ]);
  };

  const handleSaveWallet = async (e: FormEvent, editing = false) => {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      const targetMinor =
        !wNoTarget && wTarget.trim()
          ? Math.round(Number(wTarget.replace(/,/g, "")) * 100)
          : null;
      if (editing && activeWallet) {
        await apiFetch(`/destinations/wallets/${activeWallet.id}`, {
          method: "PATCH",
          body: {
            name: wName.trim(),
            category: wCat,
            target_amount_minor: targetMinor,
            clear_target: wNoTarget,
            accent_color: wColor,
          },
        });
        setEditWalletOpen(false);
      } else {
        await apiFetch("/destinations/wallets", {
          method: "POST",
          body: {
            name: wName.trim(),
            category: wCat,
            target_amount_minor: targetMinor,
            accent_color: wColor,
          },
        });
        setCreateWalletOpen(false);
      }
      setWName("");
      setWTarget("");
      await refreshAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Could not save wallet.");
    } finally {
      setBusy(false);
    }
  };

  const handleMoveToSalary = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWallet) return;
    setFormError(null);
    setBusy(true);
    try {
      const minor = Math.round(Number(moveAmount.replace(/,/g, "")) * 100);
      await apiFetch(`/destinations/wallets/${activeWallet.id}/move-to-salary`, {
        method: "POST",
        body: { amount_minor: minor },
      });
      setMoveAmount("");
      setMoveModalOpen(false);
      await refreshAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Transfer failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteWallet = async (walletId: string) => {
    setFormError(null);
    try {
      await apiFetch(`/destinations/wallets/${walletId}`, { method: "DELETE" });
      setSelectedWalletId(null);
      await refreshAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Delete failed.");
    }
  };

  const handleSaveBeneficiary = async (e: FormEvent) => {
    e.preventDefault();
    if (!bResolvedName) {
      setFormError(
        acctLookup.status === "checking"
          ? "Still checking the account. Please wait a moment."
          : acctLookup.error || "Choose a bank and enter a 10-digit account number to verify it first.",
      );
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const bank = banks.find((b) => b.code === bBankCode);
      await apiFetch("/destinations/beneficiaries", {
        method: "POST",
        body: {
          name: bLabel.trim() || bResolvedName,
          category: bCat,
          bank_code: bBankCode,
          bank_name: bank?.name || "Bank",
          account_number: bAcctNumber,
          account_name: bResolvedName,
          narration: bNarration.trim() || null,
        },
      });
      setAddBenOpen(false);
      setBLabel("");
      setBAcctNumber("");
      setBNarration("");
      await refreshAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : "Could not add beneficiary.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBen = async (id: string) => {
    await apiFetch(`/destinations/beneficiaries/${id}`, { method: "DELETE" });
    setSelectedBenId(null);
    await refreshAll();
  };

  if (!isVerified) {
    return (
      <CustomerShell>
        <div className="mx-auto max-w-[960px] px-4 py-12 md:px-8">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-8 text-center shadow-xs">
            <h1 className="text-2xl font-bold text-[#101828]">Destinations Locked Pending KYC</h1>
            <p className="mt-2 text-sm text-[#667085]">
              Complete identity verification to create Wallets and Beneficiary payout destinations.
            </p>
            <Link
              href="/kyc"
              className="mt-6 inline-flex h-11 items-center rounded-xl bg-[#33A7F5] px-6 text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              Complete KYC Verification
            </Link>
          </div>
        </div>
      </CustomerShell>
    );
  }

  return (
    <CustomerShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#101828]">Destinations</h1>
            <p className="mt-1 text-xs text-[#667085]">
              Dashboard / Destinations
              {activeWallet ? ` / ${activeWallet.name}` : activeBen ? ` / ${activeBen.name}` : ""}
            </p>
          </div>

          {!activeWallet && !activeBen && (
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                if (tab === "wallets") setCreateWalletOpen(true);
                else setAddBenOpen(true);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {tab === "wallets" ? "Create Wallet" : "Add Beneficiary"}
            </button>
          )}
        </div>

        {/* Detail View: Wallet Detail (WhatsApp #12) */}
        {activeWallet ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedWalletId(null)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#344054] hover:text-[#101828]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {activeWallet.name}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setWName(activeWallet.name);
                    setWCat(activeWallet.category);
                    setWTarget(activeWallet.target_amount_minor ? String(activeWallet.target_amount_minor / 100) : "");
                    setWNoTarget(!activeWallet.target_amount_minor);
                    setWColor(activeWallet.accent_color);
                    setEditWalletOpen(true);
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#d0d5dd] bg-white px-4 text-xs font-semibold text-[#344054]"
                >
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" /> Edit Wallet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setMoveModalOpen(true);
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-xs font-semibold text-white hover:bg-[#2986C4]"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" /> Move
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteWallet(activeWallet.id)}
                  aria-label="Delete wallet"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#fecdca] bg-[#fef3f2] text-[#d92d20]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {formError && (
              <div role="alert" className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-2.5 text-sm text-[#d92d20]">
                {formError}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Available Balance</p>
                <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
                  {formatMoney(activeWallet.available_balance_minor, activeWallet.currency)}
                </p>
                <p className="mt-1 text-xs text-[#667085]">Available in wallet</p>
              </div>
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Total Allocated</p>
                <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
                  {formatMoney(activeWallet.total_allocated_minor, activeWallet.currency)}
                </p>
                <p className="mt-1 text-xs text-[#667085]">Cumulative salary split</p>
              </div>
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Total Moved back</p>
                <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
                  {formatMoney(activeWallet.total_moved_back_minor, activeWallet.currency)}
                </p>
                <p className="mt-1 text-xs text-[#667085]">Transferred to main salary</p>
              </div>
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                <p className="text-xs text-[#667085]">Goal Progress Target</p>
                <p className="mt-2 text-sm font-bold tabular-nums text-[#101828]">
                  {activeWallet.target_amount_minor
                    ? formatMoney(activeWallet.target_amount_minor, activeWallet.currency)
                    : "No target set"}
                </p>
                {activeWallet.progress_percent !== null && (
                  <div className="mt-3 flex items-center gap-2">
                    <div className="striped-track h-2.5 flex-1 overflow-hidden rounded-full">
                      <div
                        className="h-full rounded-full bg-[#33A7F5]"
                        style={{ width: `${activeWallet.progress_percent}%` }}
                      />
                    </div>
                    <span className="text-xs font-semibold text-[#101828]">
                      {activeWallet.progress_percent}%
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e4e4e4] bg-white p-5">
              <div>
                <p className="text-xs font-medium text-[#667085]">Linked Rule</p>
                {activeWallet.linked_rule ? (
                  <p className="mt-1 text-lg font-bold text-[#101828]">
                    {activeWallet.linked_rule.name} ·{" "}
                    {formatRuleValue(
                      activeWallet.linked_rule.allocation_method,
                      activeWallet.linked_rule.allocation_value,
                      activeWallet.currency,
                    )}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-[#667085]">No split rule assigned to this wallet yet.</p>
                )}
              </div>
              <Link
                href="/split-rules"
                className="inline-flex h-10 items-center rounded-xl border border-[#d0d5dd] px-4 text-xs font-semibold text-[#344054] hover:bg-[#f5f5f5]"
              >
                {activeWallet.linked_rule ? "Reconfigure Rule" : "Create Split Rule"}
              </Link>
            </div>

            <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-[#101828]">Wallet Transaction History</h2>
                <div className="flex gap-1 rounded-xl border border-[#e4e4e4] p-1 text-xs">
                  {(["all", "allocated", "moved"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setWalletTxFilter(f)}
                      className={`rounded-lg px-3 py-1 capitalize ${
                        walletTxFilter === f ? "bg-[#EBF6FE] text-[#2986C4] font-semibold" : "text-[#667085]"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#e4e4e4] text-[#667085]">
                      <th scope="col" className="py-2.5 font-medium">Reference</th>
                      <th scope="col" className="py-2.5 font-medium">Destination</th>
                      <th scope="col" className="py-2.5 font-medium">Date</th>
                      <th scope="col" className="py-2.5 font-medium">Status</th>
                      <th scope="col" className="py-2.5 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2f4f7]">
                    {transactions
                      .filter((t) => {
                        if (walletTxFilter === "allocated") return t.tx_type === "wallet_allocation";
                        if (walletTxFilter === "moved") return t.tx_type === "wallet_to_salary";
                        return true;
                      })
                      .map((t) => (
                        <tr key={t.id}>
                          <td className="py-3 font-medium text-[#101828]">{t.reference}</td>
                          <td className="py-3 text-[#475467]">{t.destination_label}</td>
                          <td className="py-3 text-[#667085]">{formatShortDate(t.created_at)}</td>
                          <td className="py-3"><StatusBadge status={t.status} /></td>
                          <td className="py-3 text-right font-semibold tabular-nums text-[#101828]">
                            {formatMoney(t.amount_minor, t.currency)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : activeBen ? (
          /* Detail View: Beneficiary Detail (WhatsApp #12 bottom) */
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSelectedBenId(null)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#344054] hover:text-[#101828]"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {activeBen.name}
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteBen(activeBen.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 text-xs font-semibold text-[#d92d20]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove Beneficiary
              </button>
            </div>

            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-4">
                <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                  <p className="text-xs text-[#667085]">Total Allocated</p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-[#101828]">
                    {formatMoney(activeBen.total_allocated_minor, user?.default_currency || "NGN")}
                  </p>
                  <p className="mt-1 text-xs text-[#667085]">Cumulative salary split</p>
                </div>

                <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5">
                  <p className="text-xs text-[#667085]">Linked Rule</p>
                  <p className="mt-1 text-base font-bold text-[#101828]">
                    {activeBen.linked_rule
                      ? `${activeBen.linked_rule.name} (${formatRuleValue(
                          activeBen.linked_rule.allocation_method,
                          activeBen.linked_rule.allocation_value,
                          user?.default_currency || "NGN",
                        )})`
                      : "No rule linked"}
                  </p>
                  <Link
                    href="/split-rules"
                    className="mt-3 inline-flex h-9 items-center rounded-xl border border-[#d0d5dd] px-3 text-xs font-semibold text-[#344054]"
                  >
                    Reconfigure Rule
                  </Link>
                </div>

                <div className="rounded-2xl border border-[#e4e4e4] bg-white p-5 space-y-2 text-xs">
                  <p className="text-xs font-medium text-[#667085]">Account Details</p>
                  <p className="text-lg font-bold tabular-nums text-[#101828]">
                    {activeBen.masked_account_number}
                  </p>
                  <p><span className="text-[#667085]">Account Name:</span> {activeBen.account_name}</p>
                  <p><span className="text-[#667085]">Bank Name:</span> {activeBen.bank_name}</p>
                  <p><span className="text-[#667085]">Category:</span> {activeBen.category}</p>
                  {activeBen.narration && (
                    <p><span className="text-[#667085]">Narration:</span> {activeBen.narration}</p>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 lg:col-span-8">
                <h2 className="mb-4 text-base font-bold text-[#101828]">Transfer History</h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#e4e4e4] text-[#667085]">
                        <th scope="col" className="py-2.5 font-medium">Reference</th>
                        <th scope="col" className="py-2.5 font-medium">Date</th>
                        <th scope="col" className="py-2.5 font-medium">Status</th>
                        <th scope="col" className="py-2.5 text-right font-medium">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f2f4f7]">
                      {transactions.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3 font-medium text-[#101828]">{t.reference}</td>
                          <td className="py-3 text-[#667085]">{formatShortDate(t.created_at)}</td>
                          <td className="py-3"><StatusBadge status={t.status} /></td>
                          <td className="py-3 text-right font-semibold tabular-nums text-[#101828]">
                            {formatMoney(t.amount_minor, t.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Overview Tabs: Wallets vs Beneficiary */
          <>
            <div className="inline-flex rounded-xl border border-[#e4e4e4] bg-white p-1 text-sm font-medium">
              <button
                type="button"
                onClick={() => setTab("wallets")}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ${
                  tab === "wallets" ? "bg-[#EBF6FE] font-semibold text-[#2986C4]" : "text-[#667085]"
                }`}
              >
                <WalletIcon className="h-4 w-4" aria-hidden="true" /> Wallets
              </button>
              <button
                type="button"
                onClick={() => setTab("beneficiaries")}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ${
                  tab === "beneficiaries" ? "bg-[#EBF6FE] font-semibold text-[#2986C4]" : "text-[#667085]"
                }`}
              >
                <Users className="h-4 w-4" aria-hidden="true" /> Beneficiary
              </button>
            </div>

            {tab === "wallets" ? (
              <div className="space-y-6">
                {loadingWallets ? (
                  <div className="grid gap-4 md:grid-cols-3">
                    {[1, 2, 3].map((k) => (
                      <div key={k} className="h-44 animate-pulse rounded-2xl border border-[#e4e4e4] bg-white" />
                    ))}
                  </div>
                ) : wallets.length === 0 ? (
                  <div className="rounded-2xl border border-[#e4e4e4] bg-white p-12 text-center">
                    <p className="text-base font-semibold text-[#101828]">No wallets created yet</p>
                    <p className="mt-1 text-sm text-[#667085]">Create purpose-based savings pockets for automatic splits.</p>
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-3">
                    {wallets.map((w) => {
                      const accent = ACCENT_STYLES[w.accent_color] || ACCENT_STYLES.Green;
                      return (
                        <div key={w.id} className="rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-3">
                              <span className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${accent.bg} ${accent.text}`}>
                                <WalletIcon className="h-5 w-5" aria-hidden="true" />
                              </span>
                              <div>
                                <p className="text-sm font-bold text-[#101828]">{w.name}</p>
                                <p className="text-xs text-[#667085]">{w.category}</p>
                              </div>
                            </div>
                            <p className="text-lg font-bold tabular-nums text-[#101828]">
                              {formatMoney(w.available_balance_minor, w.currency)}
                            </p>
                          </div>

                          <div className="mt-5">
                            <div className="flex justify-between text-xs text-[#667085]">
                              <span>
                                {w.target_amount_minor
                                  ? `Target: ${formatMoney(w.target_amount_minor, w.currency)}`
                                  : "No target amount"}
                              </span>
                              {w.progress_percent !== null && (
                                <span className="font-semibold text-[#101828]">{w.progress_percent}%</span>
                              )}
                            </div>
                            <div className="striped-track mt-2 h-2.5 overflow-hidden rounded-full">
                              <div
                                className={`h-full rounded-full ${accent.bar}`}
                                style={{ width: `${w.progress_percent ?? 100}%` }}
                              />
                            </div>
                          </div>

                          <div className="mt-5 flex items-center justify-between border-t border-[#f2f4f7] pt-3 text-xs">
                            <span className="text-[#667085]">Created {formatShortDate(w.created_at)}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedWalletId(w.id)}
                              className="inline-flex items-center gap-1 font-semibold text-[#2986C4] hover:underline"
                            >
                              View wallet <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6">
                  <h2 className="mb-4 text-base font-bold text-[#101828]">All Wallet Activity</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#e4e4e4] text-[#667085]">
                          <th scope="col" className="py-2.5 font-medium">Reference</th>
                          <th scope="col" className="py-2.5 font-medium">Destination</th>
                          <th scope="col" className="py-2.5 font-medium">Category</th>
                          <th scope="col" className="py-2.5 font-medium">Date</th>
                          <th scope="col" className="py-2.5 font-medium">Status</th>
                          <th scope="col" className="py-2.5 text-right font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2f4f7]">
                        {transactions.map((t) => (
                          <tr key={t.id}>
                            <td className="py-3 font-medium text-[#101828]">{t.reference}</td>
                            <td className="py-3 text-[#475467]">{t.destination_label}</td>
                            <td className="py-3 text-[#667085]">{t.category_label}</td>
                            <td className="py-3 text-[#667085]">{formatShortDate(t.created_at)}</td>
                            <td className="py-3"><StatusBadge status={t.status} /></td>
                            <td className="py-3 text-right font-semibold tabular-nums text-[#101828]">
                              {formatMoney(t.amount_minor, t.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : (
              /* Beneficiaries Tab (WhatsApp #10 bottom) */
              <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-bold text-[#101828]">All Beneficiary</h2>
                  <div className="relative w-full max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#667085]" aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="Search beneficiaries"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search recipients..."
                      className="h-9 w-full rounded-xl border border-[#d0d5dd] pl-9 pr-3 text-xs"
                    />
                  </div>
                </div>

                {loadingBens ? (
                  <div className="h-40 animate-pulse rounded-xl bg-[#f5f5f5]" />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#e4e4e4] text-[#667085]">
                          <th scope="col" className="py-2.5 font-medium">Recipient / Entity</th>
                          <th scope="col" className="py-2.5 font-medium">Bank Name</th>
                          <th scope="col" className="py-2.5 font-medium">Account Number</th>
                          <th scope="col" className="py-2.5 font-medium">Category</th>
                          <th scope="col" className="py-2.5 font-medium">Linked Rule</th>
                          <th scope="col" className="py-2.5 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2f4f7]">
                        {beneficiaries
                          .filter((b) =>
                            `${b.name} ${b.bank_name} ${b.account_name}`
                              .toLowerCase()
                              .includes(search.toLowerCase()),
                          )
                          .map((b) => (
                            <tr key={b.id} className="hover:bg-[#fafafa]">
                              <td className="py-3 font-semibold text-[#101828]">{b.name}</td>
                              <td className="py-3 text-[#475467]">{b.bank_name}</td>
                              <td className="py-3 tabular-nums text-[#475467]">{b.masked_account_number}</td>
                              <td className="py-3 text-[#475467]">{b.category}</td>
                              <td className="py-3 text-[#475467]">
                                {b.linked_rule ? b.linked_rule.name : "Not linked"}
                              </td>
                              <td className="py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => setSelectedBenId(b.id)}
                                  className="font-semibold text-[#2986C4] hover:underline"
                                >
                                  View
                                </button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Create / Edit Wallet Modal */}
      <Modal
        open={createWalletOpen || editWalletOpen}
        onClose={() => {
          setCreateWalletOpen(false);
          setEditWalletOpen(false);
        }}
        title={editWalletOpen ? "Edit Wallet" : "Create New Wallet"}
        maxWidthClass="max-w-[480px]"
      >
        {formError && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {formError}
          </div>
        )}
        <form onSubmit={(e) => void handleSaveWallet(e, editWalletOpen)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="dest-wname" className="mb-1 block text-sm font-medium text-[#344054]">
                Wallet Name *
              </label>
              <input
                id="dest-wname"
                required
                value={wName}
                onChange={(e) => setWName(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="dest-wcat" className="mb-1 block text-sm font-medium text-[#344054]">
                Select Category
              </label>
              <select
                id="dest-wcat"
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
              <label htmlFor="dest-wtarget" className="mb-1 block text-sm font-medium text-[#344054]">
                Budget Target Amount
              </label>
              <input
                id="dest-wtarget"
                type="text"
                inputMode="numeric"
                disabled={wNoTarget}
                value={wTarget}
                onChange={(e) => setWTarget(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm disabled:bg-[#f5f5f5]"
              />
              <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-[#475467]">
                <input type="checkbox" checked={wNoTarget} onChange={(e) => setWNoTarget(e.target.checked)} />
                No Targeted Amount
              </label>
            </div>
            <div>
              <label htmlFor="dest-wcolor" className="mb-1 block text-sm font-medium text-[#344054]">
                Accent Color
              </label>
              <select
                id="dest-wcolor"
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
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            {busy ? "Saving..." : "Save"}
          </button>
        </form>
      </Modal>

      {/* Move Wallet Funds to Salary Account Modal (FR-11) */}
      <Modal
        open={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        title="Move Funds to Salary Account"
        subtitle={`Transfer funds back from ${activeWallet?.name || "wallet"} into your Salary Account.`}
        maxWidthClass="max-w-[420px]"
      >
        {formError && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {formError}
          </div>
        )}
        <form onSubmit={handleMoveToSalary} className="space-y-4">
          <div>
            <label htmlFor="move-amt" className="mb-1 block text-sm font-medium text-[#344054]">
              Amount ({activeWallet?.currency || "NGN"})
            </label>
            <input
              id="move-amt"
              type="text"
              inputMode="decimal"
              required
              value={moveAmount}
              onChange={(e) => setMoveAmount(e.target.value)}
              placeholder="e.g. 50000"
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            {busy ? "Moving..." : "Move to Salary Account"}
          </button>
        </form>
      </Modal>

      {/* Add Recipient/Beneficiary Modal (WhatsApp #15 bottom) */}
      <Modal
        open={addBenOpen}
        onClose={() => setAddBenOpen(false)}
        title="Add Recipient/Beneficiary"
        maxWidthClass="max-w-[500px]"
      >
        {formError && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {formError}
          </div>
        )}
        <form onSubmit={handleSaveBeneficiary} className="space-y-4">
          <div>
            <label htmlFor="ben-bank" className="mb-1 block text-sm font-medium text-[#344054]">
              Bank Name *
            </label>
            <BankCombobox
              id="ben-bank"
              required
              banks={banks}
              value={bBankCode}
              onChange={setBBankCode}
              placeholder="Type to search, e.g. Access Bank"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ben-acct" className="mb-1 block text-sm font-medium text-[#344054]">
                Account Number (10 Digits) *
              </label>
              <input
                id="ben-acct"
                required
                maxLength={10}
                inputMode="numeric"
                value={bAcctNumber}
                onChange={(e) => setBAcctNumber(e.target.value.replace(/\D/g, ""))}
                placeholder="e.g. 0123456789"
                aria-describedby="ben-acct-status"
                aria-invalid={acctLookup.status === "error" || undefined}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
              />
              <p id="ben-acct-status" aria-live="polite" className="mt-1 min-h-4 text-xs">
                {acctLookup.status === "checking" && <span className="text-[#667085]">Looking up account...</span>}
                {acctLookup.status === "found" && (
                  <span className="inline-flex items-center gap-1 font-semibold text-[#0f9523]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" /> {bResolvedName}
                  </span>
                )}
                {acctLookup.status === "error" && <span className="text-[#d92d20]">{acctLookup.error}</span>}
              </p>
            </div>
            <div>
              <label htmlFor="ben-cat" className="mb-1 block text-sm font-medium text-[#344054]">
                Select Category
              </label>
              <select
                id="ben-cat"
                value={bCat}
                onChange={(e) => setBCat(e.target.value as BeneficiaryCategory)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {["Family", "Personal", "Rent", "Utilities", "Education", "Bills", "Food & Drinks", "Family Support", "Other"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="ben-label" className="mb-1 block text-sm font-medium text-[#344054]">
                Recipient Name
              </label>
              <input
                id="ben-label"
                value={bLabel}
                onChange={(e) => setBLabel(e.target.value)}
                placeholder={bResolvedName || "e.g. Folake Adebayo"}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="ben-narration" className="mb-1 block text-sm font-medium text-[#344054]">
                Payment Narration (optional)
              </label>
              <input
                id="ben-narration"
                value={bNarration}
                onChange={(e) => setBNarration(e.target.value)}
                placeholder="e.g. payment for rent"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            {busy ? "Saving..." : "Save Beneficiary"}
          </button>
        </form>
      </Modal>
    </CustomerShell>
  );
}

export default function DestinationsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#fbfdff]" />}>
      <DestinationsContent />
    </Suspense>
  );
}
