"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, SlidersHorizontal, Users, Wallet } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { PrioritySelect } from "@/components/ui/PrioritySlider";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import type {
  AllocationMethod,
  BankInfo,
  BeneficiaryCategory,
  BeneficiaryOut,
  DestinationType,
  WalletCategory,
  WalletOut,
} from "@/lib/types";

const STEPS = [
  { id: 1, title: "Income", subtitle: "Salary Info", Icon: Building2 },
  { id: 2, title: "Wallets", subtitle: "Savings Pocket", Icon: Wallet },
  { id: 3, title: "Recipients", subtitle: "Beneficiary", Icon: Users },
  { id: 4, title: "Rules", subtitle: "Split Strategy", Icon: SlidersHorizontal },
] as const;

export function SetupChecklistModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Step 1: Salary Income Source
  const [employer, setEmployer] = useState(user?.employer_name ?? "");
  const [salaryAmount, setSalaryAmount] = useState(
    user?.monthly_salary_minor ? String(user.monthly_salary_minor / 100) : "850000",
  );
  const [paydayDay, setPaydayDay] = useState<number>(user?.expected_salary_day ?? 25);

  // Step 2: Create First Wallet
  const [walletName, setWalletName] = useState("");
  const [walletCat, setWalletCat] = useState<WalletCategory>("Emergency");
  const [walletTarget, setWalletTarget] = useState("");
  const [noTarget, setNoTarget] = useState(false);
  const [accentColor, setAccentColor] = useState("Green");
  const [createdWallet, setCreatedWallet] = useState<WalletOut | null>(null);

  // Step 3: Create First Beneficiary
  const [bankCode, setBankCode] = useState("");
  const [acctNumber, setAcctNumber] = useState("");
  const [resolvedAcctName, setResolvedAcctName] = useState("");
  const [benLabel, setBenLabel] = useState("");
  const [benCategory, setBenCategory] = useState<BeneficiaryCategory>("Family");
  const [benNarration, setBenNarration] = useState("");
  const [createdBen, setCreatedBen] = useState<BeneficiaryOut | null>(null);
  const [resolvingBank, setResolvingBank] = useState(false);

  // Step 4: Create First Split Rule
  const [ruleName, setRuleName] = useState("");
  const [priority, setPriority] = useState(1);
  const [destType, setDestType] = useState<DestinationType>("wallet");
  const [destId, setDestId] = useState("");
  const [allocMethod, setAllocMethod] = useState<AllocationMethod>("fixed");
  const [allocAmount, setAllocAmount] = useState("50000");

  const { data: banks = [] } = useQuery({
    queryKey: ["banks"],
    queryFn: () => apiFetch<BankInfo[]>("/destinations/banks"),
    enabled: open && user?.kyc_status === "approved",
  });

  const { data: existingWallets = [] } = useQuery({
    queryKey: ["wallets"],
    queryFn: () => apiFetch<WalletOut[]>("/destinations/wallets"),
    enabled: open && user?.kyc_status === "approved",
  });

  const { data: existingBens = [] } = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () => apiFetch<BeneficiaryOut[]>("/destinations/beneficiaries"),
    enabled: open && user?.kyc_status === "approved",
  });

  useEffect(() => {
    if (bankCode && acctNumber.length === 10 && user?.kyc_status === "approved") {
      setResolvingBank(true);
      setResolvedAcctName("");
      apiFetch<{ account_name: string }>(
        `/destinations/banks/resolve?bank_code=${encodeURIComponent(bankCode)}&account_number=${encodeURIComponent(acctNumber)}`,
      )
        .then((res) => setResolvedAcctName(res.account_name))
        .catch(() => setResolvedAcctName(""))
        .finally(() => setResolvingBank(false));
    }
  }, [bankCode, acctNumber, user?.kyc_status]);

  const allWallets = useMemo(
    () =>
      createdWallet
        ? [createdWallet, ...existingWallets.filter((w) => w.id !== createdWallet.id)]
        : existingWallets,
    [createdWallet, existingWallets],
  );
  const allBens = useMemo(
    () =>
      createdBen
        ? [createdBen, ...existingBens.filter((b) => b.id !== createdBen.id)]
        : existingBens,
    [createdBen, existingBens],
  );

  useEffect(() => {
    if (destType === "wallet" && allWallets[0] && !destId) {
      setDestId(allWallets[0].id);
    } else if (destType === "beneficiary" && allBens[0] && !destId) {
      setDestId(allBens[0].id);
    }
  }, [destType, allWallets, allBens, destId]);

  const invalidateFinance = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["wallets"] }),
      queryClient.invalidateQueries({ queryKey: ["beneficiaries"] }),
      queryClient.invalidateQueries({ queryKey: ["split-rules"] }),
    ]);
  };

  const handleSaveSalary = async () => {
    setError(null);
    setBusy(true);
    try {
      const parsedMajor = Number(salaryAmount.replace(/,/g, ""));
      await apiFetch("/profile/salary-source", {
        method: "PATCH",
        body: {
          employer_name: employer.trim() || null,
          monthly_salary_minor: parsedMajor > 0 ? Math.round(parsedMajor * 100) : null,
          expected_salary_day: paydayDay,
        },
      });
      await refreshUser();
      await invalidateFinance();
      setStep(2);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Could not save salary info");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWallet = async () => {
    if (!walletName.trim()) {
      setStep(3);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const targetMinor =
        !noTarget && walletTarget.trim()
          ? Math.round(Number(walletTarget.replace(/,/g, "")) * 100)
          : null;
      const w = await apiFetch<WalletOut>("/destinations/wallets", {
        method: "POST",
        body: {
          name: walletName.trim(),
          category: walletCat,
          target_amount_minor: targetMinor && targetMinor > 0 ? targetMinor : null,
          accent_color: accentColor,
        },
      });
      setCreatedWallet(w);
      setDestType("wallet");
      setDestId(w.id);
      await invalidateFinance();
      setStep(3);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Could not create wallet");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBeneficiary = async () => {
    if (!bankCode || acctNumber.length !== 10 || !resolvedAcctName) {
      setStep(4);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const selectedBank = banks.find((b) => b.code === bankCode);
      const ben = await apiFetch<BeneficiaryOut>("/destinations/beneficiaries", {
        method: "POST",
        body: {
          name: benLabel.trim() || resolvedAcctName,
          category: benCategory,
          bank_code: bankCode,
          bank_name: selectedBank?.name || "Bank",
          account_number: acctNumber,
          account_name: resolvedAcctName,
          narration: benNarration.trim() || null,
        },
      });
      setCreatedBen(ben);
      await invalidateFinance();
      setStep(4);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Could not add beneficiary");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRule = async () => {
    if (!ruleName.trim() || !destId) {
      onClose();
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const raw = Number(allocAmount.replace(/,/g, ""));
      const allocation_value =
        allocMethod === "fixed" ? Math.round(raw * 100) : Math.round(raw * 100);
      await apiFetch("/splits/rules", {
        method: "POST",
        body: {
          name: ruleName.trim(),
          destination_type: destType,
          destination_id: destId,
          allocation_method: allocMethod,
          allocation_value,
          priority,
          activate: true,
        },
      });
      await invalidateFinance();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : "Could not create split rule");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Configure your Salary Partitions"
      subtitle="Complete 4 steps to activate automated payroll distribution."
      maxWidthClass="max-w-[640px]"
    >
      {/* 4-Step Horizontal Stepper (PRD §6.2) */}
      <nav aria-label="Setup steps" className="mb-6">
        <ol className="grid grid-cols-4 gap-2">
          {STEPS.map(({ id, title, subtitle, Icon }) => {
            const done = step > id;
            const current = step === id;
            return (
              <li
                key={id}
                aria-current={current ? "step" : undefined}
                className="flex flex-col items-center text-center"
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-full border text-sm font-semibold transition ${
                    done
                      ? "border-[#33A7F5] bg-[#33A7F5] text-white"
                      : current
                        ? "border-[#33A7F5] bg-[#EBF6FE] text-[#2986C4]"
                        : "border-[#e4e4e4] bg-[#f5f5f5] text-[#667085]"
                  }`}
                >
                  {done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                </div>
                <span className="mt-1.5 text-xs font-semibold text-[#101828]">{title}</span>
                <span className="text-[11px] text-[#667085]">{subtitle}</span>
              </li>
            );
          })}
        </ol>
      </nav>

      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3.5 py-2.5 text-sm text-[#d92d20]">
          {error}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[#101828]">Salary Income Source</h2>
          <div>
            <label htmlFor="setup-employer" className="mb-1 block text-sm font-medium text-[#344054]">
              Employer
            </label>
            <input
              id="setup-employer"
              type="text"
              value={employer}
              onChange={(e) => setEmployer(e.target.value)}
              placeholder="e.g. Talent Nation"
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-salary" className="mb-1 block text-sm font-medium text-[#344054]">
                Monthly Salary Amount (₦)
              </label>
              <input
                id="setup-salary"
                type="text"
                inputMode="numeric"
                value={salaryAmount}
                onChange={(e) => setSalaryAmount(e.target.value)}
                placeholder="850000"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="setup-payday" className="mb-1 block text-sm font-medium text-[#344054]">
                Expected Payday Day of Month
              </label>
              <select
                id="setup-payday"
                value={paydayDay}
                onChange={(e) => setPaydayDay(Number(e.target.value))}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}th of month
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              Skip
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveSalary}
              className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
            >
              {busy ? "Saving..." : "Next"}
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[#101828]">Create First Wallet</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-wname" className="mb-1 block text-sm font-medium text-[#344054]">
                Wallet Name *
              </label>
              <input
                id="setup-wname"
                type="text"
                value={walletName}
                onChange={(e) => setWalletName(e.target.value)}
                placeholder="e.g. Children school fees"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="setup-wcat" className="mb-1 block text-sm font-medium text-[#344054]">
                Select Category
              </label>
              <select
                id="setup-wcat"
                value={walletCat}
                onChange={(e) => setWalletCat(e.target.value as WalletCategory)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {["Savings", "Emergency", "Rent", "Bills", "Education", "Travel", "Vacation", "Investment", "Other"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="setup-wtarget" className="mb-1 block text-sm font-medium text-[#344054]">
                Budget Target Amount (₦)
              </label>
              <input
                id="setup-wtarget"
                type="text"
                inputMode="numeric"
                disabled={noTarget}
                value={walletTarget}
                onChange={(e) => setWalletTarget(e.target.value)}
                placeholder="e.g. 1500000"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm disabled:bg-[#f5f5f5]"
              />
              <label className="mt-2 inline-flex items-center gap-2 text-xs text-[#475467]">
                <input
                  type="checkbox"
                  checked={noTarget}
                  onChange={(e) => setNoTarget(e.target.checked)}
                />
                No Targeted Amount
              </label>
            </div>
            <div>
              <label htmlFor="setup-wcolor" className="mb-1 block text-sm font-medium text-[#344054]">
                Accent Color
              </label>
              <select
                id="setup-wcolor"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {["Green", "Orange", "Purple", "Blue"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              Go Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveWallet}
              className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
            >
              {busy ? "Saving..." : walletName.trim() ? "Next" : "Skip"}
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[#101828]">Create First Recipient/Beneficiary</h2>
          <div>
            <label htmlFor="setup-bname" className="mb-1 block text-sm font-medium text-[#344054]">
              Bank Name
            </label>
            <select
              id="setup-bname"
              value={bankCode}
              onChange={(e) => setBankCode(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
            >
              <option value="">Select bank...</option>
              {banks.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-bacct" className="mb-1 block text-sm font-medium text-[#344054]">
                Account Number (10 Digits)
              </label>
              <input
                id="setup-bacct"
                type="text"
                inputMode="numeric"
                maxLength={10}
                value={acctNumber}
                onChange={(e) => setAcctNumber(e.target.value.replace(/\D/g, ""))}
                placeholder="e.g. 0123456789"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
              />
              {resolvingBank && <p className="mt-1 text-xs text-[#667085]">Resolving account...</p>}
              {resolvedAcctName && (
                <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#0f9523]">
                  <Check className="h-3.5 w-3.5" /> {resolvedAcctName}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="setup-bcat" className="mb-1 block text-sm font-medium text-[#344054]">
                Select Category
              </label>
              <select
                id="setup-bcat"
                value={benCategory}
                onChange={(e) => setBenCategory(e.target.value as BeneficiaryCategory)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
              >
                {["Family", "Personal", "Rent", "Utilities", "Education", "Bills", "Food & Drinks", "Family Support", "Other"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-blabel" className="mb-1 block text-sm font-medium text-[#344054]">
                Recipient Label
              </label>
              <input
                id="setup-blabel"
                type="text"
                value={benLabel}
                onChange={(e) => setBenLabel(e.target.value)}
                placeholder={resolvedAcctName || "e.g. Landlord"}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="setup-bnarration" className="mb-1 block text-sm font-medium text-[#344054]">
                Payment Narration (Optional)
              </label>
              <input
                id="setup-bnarration"
                type="text"
                value={benNarration}
                onChange={(e) => setBenNarration(e.target.value)}
                placeholder="e.g. payment for rent"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              Go Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveBeneficiary}
              className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
            >
              {busy ? "Saving..." : resolvedAcctName ? "Next" : "Skip"}
            </button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[#101828]">Create First Split Rule</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-rname" className="mb-1 block text-sm font-medium text-[#344054]">
                Rule Name *
              </label>
              <input
                id="setup-rname"
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g. Emergency Reserve"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <PrioritySelect id="setup-rprio" value={priority} onChange={setPriority} />
          </div>

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-[#344054]">Destination Type *</legend>
            <div className="grid grid-cols-2 gap-3">
              {[
                { val: "wallet" as const, label: "Move to Wallet", sub: "Internal savings/budget" },
                { val: "beneficiary" as const, label: "Send to Beneficiary", sub: "External bank payout" },
              ].map((opt) => (
                <label
                  key={opt.val}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 ${
                    destType === opt.val ? "border-[#33A7F5] bg-[#EBF6FE]/50" : "border-[#e4e4e4]"
                  }`}
                >
                  <input
                    type="radio"
                    name="setup-dest-type"
                    checked={destType === opt.val}
                    onChange={() => {
                      setDestType(opt.val);
                      setDestId("");
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-[#101828]">{opt.label}</span>
                    <span className="block text-xs text-[#667085]">{opt.sub}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor="setup-rdest" className="mb-1 block text-sm font-medium text-[#344054]">
              {destType === "wallet" ? "Select Wallet *" : "Select Beneficiary *"}
            </label>
            <select
              id="setup-rdest"
              value={destId}
              onChange={(e) => setDestId(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
            >
              <option value="">Choose destination...</option>
              {destType === "wallet"
                ? allWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.category})
                    </option>
                  ))
                : allBens.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.bank_name})
                    </option>
                  ))}
            </select>
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-[#344054]">Allocation Method & Value *</span>
            <div className="mb-2 inline-flex rounded-xl border border-[#e4e4e4] p-1">
              <button
                type="button"
                onClick={() => setAllocMethod("fixed")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  allocMethod === "fixed" ? "bg-[#33A7F5] text-white" : "text-[#475467]"
                }`}
              >
                Fix Amount (₦)
              </button>
              <button
                type="button"
                onClick={() => setAllocMethod("percentage")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  allocMethod === "percentage" ? "bg-[#33A7F5] text-white" : "text-[#475467]"
                }`}
              >
                Percentage (%)
              </button>
            </div>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Allocation value"
              value={allocAmount}
              onChange={(e) => setAllocAmount(e.target.value)}
              placeholder={allocMethod === "fixed" ? "e.g. 50000" : "e.g. 20"}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              Go Back
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveRule}
              className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
            >
              {busy ? "Activating..." : "Complete Setup & Launch Dashboard"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
