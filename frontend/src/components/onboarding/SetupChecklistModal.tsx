"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, CheckCircle2, ChevronDown, FileText, Lock, RefreshCw, Users, Wallet, type LucideIcon } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { BankCombobox } from "@/components/ui/BankCombobox";
import { formatMoney } from "@/lib/format";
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

const STEPS: ReadonlyArray<{ id: number; title: string; subtitle: string; Icon: LucideIcon }> = [
  { id: 1, title: "Income", subtitle: "Salary Info", Icon: Briefcase },
  { id: 2, title: "Wallets", subtitle: "Savings Pocket", Icon: Lock },
  { id: 3, title: "Recipients", subtitle: "Beneficiary", Icon: FileText },
  { id: 4, title: "Rules", subtitle: "Split Strategy", Icon: RefreshCw },
];

const ACCENT_SWATCH: Record<string, string> = {
  Green: "#17B26A",
  Orange: "#F79009",
  Purple: "#7A5AF8",
  Blue: "#33A7F5",
};

// Figma "salary split" field styles: 60px fields, 8px radius, light border.
const FIELD =
  "h-[60px] w-full rounded-lg border border-[#E4E7EC] bg-white px-3.5 text-sm text-[#101828] placeholder:text-[#98A2B3] disabled:bg-[#f5f5f5]";
const SELECT = `${FIELD} appearance-none pr-11`;

/** Native select with the design's chevron (keeps native keyboard and mobile pickers). */
function SelectBox({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`relative ${className}`}>
      {children}
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#475467]" />
    </div>
  );
}

const ordinal = (n: number) => {
  const rem100 = n % 100;
  const suffix = rem100 >= 11 && rem100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
};
const LABEL = "mb-1.5 block text-[13px] font-medium text-[#344054]";
const BTN_PRIMARY =
  "h-[60px] rounded-lg bg-[#33A7F5] text-sm font-medium text-white hover:bg-[#2986C4] disabled:opacity-60";
const BTN_SECONDARY =
  "h-[60px] rounded-lg border border-[#D0D5DD] bg-white text-sm font-medium text-[#344054] hover:bg-[#f9fafb]";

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
    enabled: open,
  });

  const { data: existingWallets = [] } = useQuery({
    queryKey: ["wallets"],
    queryFn: () => apiFetch<WalletOut[]>("/destinations/wallets"),
    enabled: open,
  });

  const { data: existingBens = [] } = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () => apiFetch<BeneficiaryOut[]>("/destinations/beneficiaries"),
    enabled: open,
  });

  useEffect(() => {
    if (bankCode && acctNumber.length === 10) {
      setResolvingBank(true);
      setResolvedAcctName("");
      apiFetch<{ account_name: string }>(
        `/destinations/banks/resolve?bank_code=${encodeURIComponent(bankCode)}&account_number=${encodeURIComponent(acctNumber)}`,
      )
        .then((res) => {
          setResolvedAcctName(res.account_name);
          // D3: beneficiary name is pre-filled from the bank lookup and stays editable.
          setBenLabel((prev) => prev || res.account_name);
        })
        .catch(() => setResolvedAcctName(""))
        .finally(() => setResolvingBank(false));
    }
  }, [bankCode, acctNumber]);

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

  const lastStepTitle =
    step === 1 ? "Salary Income Source" : step === 2 ? "Create First Wallet" : step === 3 ? "Create First Recipient/Beneficiary" : "Create First Split Rule";

  return (
    <Modal open={open} onClose={onClose} maxWidthClass="max-w-[674px]" hideCloseButton>
      {/* Header: centred title on a soft grey wash (Figma "salary split") */}
      <div className="-mx-6 -mt-6 rounded-t-[20px] bg-[radial-gradient(120%_100%_at_50%_0%,#ECEEF1_0%,#F5F6F8_35%,#FFFFFF_75%)] px-6 pb-2 pt-9 text-center md:-mx-7 md:-mt-7 md:px-7">
        <h2 className="font-display text-[22px] font-semibold text-[#101828]">Configure your Salary Partitions</h2>
        <p className="mt-1 text-[13px] text-[#475467]">Complete 4 steps to activate automated payroll distribution.</p>
      </div>

      {/* 4-step progress with connecting nodes */}
      <nav aria-label="Setup progress" className="mt-4">
        <ol className="grid grid-cols-4">
          {STEPS.map(({ id, title, subtitle, Icon }, index) => {
            const reached = step >= id;
            const current = step === id;
            const next = STEPS[index + 1];
            return (
              <li
                key={id}
                aria-current={current ? "step" : undefined}
                className="relative flex flex-col items-center text-center"
              >
                {next && (
                  // Connector to the next step: solid once passed; from the current step, a light
                  // line ends in a progress node; ahead of that, a pale track.
                  <span aria-hidden="true" className="absolute left-[calc(50%+24px)] right-[calc(-50%+24px)] top-6 h-0.5 -translate-y-1/2">
                    {step > id ? (
                      <span className="absolute inset-0 bg-[#33A7F5]" />
                    ) : step === id ? (
                      <>
                        <span className="absolute inset-0 bg-[#EEEEEE]" />
                        <span className="absolute inset-y-0 left-0 w-[43%] bg-[#99D3FA]" />
                        <span className="absolute left-[43%] top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#33A7F5]" />
                      </>
                    ) : (
                      <span className="absolute inset-0 bg-[#EEEEEE]" />
                    )}
                  </span>
                )}
                <span
                  className={`relative z-10 flex h-12 w-12 items-center justify-center rounded-[10px] ${
                    reached ? "bg-[#D2EDFF] text-[#33A7F5]" : "border border-[#DDDDDD] bg-white text-[#C4C4C4]"
                  }`}
                >
                  <Icon className="h-5 w-5" strokeWidth={reached ? 2.2 : 1.8} aria-hidden="true" />
                </span>
                <span className="mt-2 text-sm text-[#101828]">{title}</span>
                <span className="text-[11px] text-[#667085]">
                  {subtitle}
                  <span className="sr-only">{step > id ? " (completed)" : current ? " (current step)" : ""}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </nav>

      <h3 className="mt-6 text-base font-medium text-[#101828]">{lastStepTitle}</h3>

      {error && (
        <div role="alert" className="mt-3 rounded-lg border border-[#fecdca] bg-[#fef3f2] px-3.5 py-2.5 text-sm text-[#d92d20]">
          {error}
        </div>
      )}

      {step === 1 && (
        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="setup-employer" className={LABEL}>Employer</label>
            <input
              id="setup-employer"
              type="text"
              value={employer}
              onChange={(e) => setEmployer(e.target.value)}
              placeholder="Talent Nation"
              className={FIELD}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-salary" className={LABEL}>Monthly Salary Amount</label>
              <div className="relative">
                <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[#475467]">₦</span>
                <input
                  id="setup-salary"
                  type="text"
                  inputMode="numeric"
                  value={salaryAmount}
                  onChange={(e) => setSalaryAmount(e.target.value)}
                  placeholder="850,000"
                  className={`${FIELD} pl-7 tabular-nums`}
                />
              </div>
            </div>
            <div>
              <label htmlFor="setup-payday" className={LABEL}>Expected Payday Day of Month</label>
              <SelectBox>
                <select
                  id="setup-payday"
                  value={paydayDay}
                  onChange={(e) => setPaydayDay(Number(e.target.value))}
                  className={SELECT}
                >
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {ordinal(d)}
                    </option>
                  ))}
                </select>
              </SelectBox>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="setup-wname" className={LABEL}>Wallet Name *</label>
            <input
              id="setup-wname"
              type="text"
              value={walletName}
              onChange={(e) => setWalletName(e.target.value)}
              placeholder="e.g Children school fees"
              className={FIELD}
            />
          </div>
          <div>
            <label htmlFor="setup-wcat" className={LABEL}>Select Category</label>
            <SelectBox>
              <select
                id="setup-wcat"
                value={walletCat}
                onChange={(e) => setWalletCat(e.target.value as WalletCategory)}
                className={SELECT}
              >
                {["Savings", "Emergency", "Rent", "Bills", "Education", "Travel", "Vacation", "Investment", "Other"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </SelectBox>
          </div>
          <div>
            <label htmlFor="setup-wtarget" className={LABEL}>Budget Target Amount (₦)</label>
            <input
              id="setup-wtarget"
              type="text"
              inputMode="numeric"
              disabled={noTarget}
              value={walletTarget}
              onChange={(e) => setWalletTarget(e.target.value)}
              placeholder="e.g ₦1,500,000"
              className={`${FIELD} tabular-nums`}
            />
            <label className="mt-2 inline-flex items-center gap-2 text-[13px] text-[#344054]">
              <input
                type="checkbox"
                checked={noTarget}
                onChange={(e) => setNoTarget(e.target.checked)}
                className="h-4 w-4 rounded border-[#D0D5DD]"
              />
              No Targeted Amount
            </label>
          </div>
          <div>
            <label htmlFor="setup-wcolor" className={LABEL}>Accent Color</label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full"
                style={{ backgroundColor: ACCENT_SWATCH[accentColor] ?? "#98A2B3" }}
              />
              <SelectBox>
                <select
                  id="setup-wcolor"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className={`${SELECT} pl-[52px]`}
                >
                  {["Green", "Orange", "Purple", "Blue"].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </SelectBox>
            </div>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="mt-4 space-y-4 rounded-xl border border-[#F2F4F7] p-5">
          <div>
            <label htmlFor="setup-bname" className={LABEL}>Bank Name *</label>
            <BankCombobox
              id="setup-bname"
              banks={banks}
              value={bankCode}
              onChange={(code) => {
                setBankCode(code);
                setResolvedAcctName("");
              }}
              inputClassName="h-[60px] rounded-lg border-[#E4E7EC]"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-bacct" className={LABEL}>Account Number (10 Digits)</label>
              <input
                id="setup-bacct"
                type="text"
                inputMode="numeric"
                maxLength={10}
                value={acctNumber}
                onChange={(e) => setAcctNumber(e.target.value.replace(/\D/g, ""))}
                placeholder="e.g 1234567898"
                aria-describedby="setup-bacct-status"
                className={`${FIELD} tabular-nums`}
              />
              <p id="setup-bacct-status" aria-live="polite" className="mt-1.5 min-h-5 text-[13px]">
                {resolvingBank ? (
                  <span className="text-[#667085]">Checking account...</span>
                ) : resolvedAcctName ? (
                  <span className="inline-flex items-center gap-1.5 text-[#17B26A]">
                    {resolvedAcctName} <CheckCircle2 className="h-4 w-4 fill-[#17B26A] text-white" aria-hidden="true" />
                  </span>
                ) : null}
              </p>
            </div>
            <div>
              <label htmlFor="setup-bcat" className={LABEL}>Select Category</label>
              <SelectBox>
                <select
                  id="setup-bcat"
                  value={benCategory}
                  onChange={(e) => setBenCategory(e.target.value as BeneficiaryCategory)}
                  className={SELECT}
                >
                  {["Family", "Personal", "Rent", "Utilities", "Education", "Bills", "Food & Drinks", "Family Support", "Other"].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </SelectBox>
            </div>
          </div>
          <div>
            <label htmlFor="setup-blabel" className={LABEL}>Beneficiary Name</label>
            <input
              id="setup-blabel"
              type="text"
              value={benLabel}
              onChange={(e) => setBenLabel(e.target.value)}
              placeholder={resolvedAcctName || "Filled in after the account is verified"}
              className={FIELD}
            />
          </div>
          <div>
            <label htmlFor="setup-bnarration" className={LABEL}>Payment Narration / Reference Note (optional)</label>
            <input
              id="setup-bnarration"
              type="text"
              value={benNarration}
              onChange={(e) => setBenNarration(e.target.value)}
              placeholder="e.g., payment for rent"
              className={FIELD}
            />
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="setup-rname" className={LABEL}>Rule Name *</label>
              <input
                id="setup-rname"
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="e.g Payment for gbese"
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="setup-rprio" className={LABEL}>Priority</label>
              <SelectBox>
                <select
                  id="setup-rprio"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                  aria-describedby="setup-rprio-hint"
                  className={SELECT}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </SelectBox>
              <span id="setup-rprio-hint" className="sr-only">1 is the highest priority, 10 the lowest.</span>
            </div>
          </div>

          <fieldset>
            <legend className={LABEL}>Destination Type *</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { val: "wallet" as const, label: "Move to Wallet", sub: "Internal budget, savings account", Icon: Wallet },
                { val: "beneficiary" as const, label: "Send to Beneficiary", sub: "External bank payout", Icon: Users },
              ].map((opt) => {
                const checked = destType === opt.val;
                return (
                  <label
                    key={opt.val}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 ${
                      checked ? "border-[#101828]" : "border-[#E4E7EC]"
                    } has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#33A7F5]`}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#F2F4F7] text-[#101828]">
                      <opt.Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-[#101828]">{opt.label}</span>
                      <span className="block truncate text-xs text-[#667085]">{opt.sub}</span>
                    </span>
                    <input
                      type="radio"
                      name="setup-dest-type"
                      checked={checked}
                      onChange={() => {
                        setDestType(opt.val);
                        setDestId("");
                      }}
                      className="h-5 w-5 shrink-0 accent-[#101828]"
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div>
            <label htmlFor="setup-rdest" className={LABEL}>
              {destType === "wallet" ? "Select Wallet *" : "Select Beneficiary *"}
            </label>
            <SelectBox>
              <select
                id="setup-rdest"
                value={destId}
                onChange={(e) => setDestId(e.target.value)}
                className={SELECT}
              >
                <option value="">{destType === "wallet" ? "Choose a wallet" : "Choose a beneficiary"}</option>
                {destType === "wallet"
                  ? allWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} (current bal: {formatMoney(w.available_balance_minor, w.currency, 2)})
                      </option>
                    ))
                  : allBens.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.bank_name})
                      </option>
                    ))}
              </select>
            </SelectBox>
          </div>

          <div>
            <span id="setup-alloc-label" className={LABEL}>Allocation Method &amp; Value *</span>
            <div role="radiogroup" aria-labelledby="setup-alloc-label" className="mb-2 inline-flex rounded-lg bg-[#F9FAFB] p-1">
              {[
                { val: "fixed" as const, label: "Fix Amount (₦)" },
                { val: "percentage" as const, label: "Percentage (%)" },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  role="radio"
                  aria-checked={allocMethod === opt.val}
                  onClick={() => setAllocMethod(opt.val)}
                  className={`rounded-md px-3 py-1.5 text-xs ${
                    allocMethod === opt.val ? "bg-[#EAECF0] font-semibold text-[#101828]" : "text-[#667085]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              inputMode="decimal"
              aria-labelledby="setup-alloc-label"
              value={allocAmount}
              onChange={(e) => setAllocAmount(e.target.value)}
              placeholder={allocMethod === "fixed" ? "e.g ₦30,000" : "e.g 20"}
              className={`${FIELD} tabular-nums`}
            />
          </div>
        </div>
      )}

      {/* Footer: divider, then the step actions */}
      <div className="-mx-6 mt-6 border-t border-[#F2F4F7] px-6 pt-6 md:-mx-7 md:px-7">
        {step === 1 && (
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(2)} className={BTN_SECONDARY}>Skip</button>
            <button type="button" disabled={busy} onClick={handleSaveSalary} className={BTN_PRIMARY}>
              {busy ? "Saving..." : "Next"}
            </button>
          </div>
        )}
        {step === 2 && (
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(1)} className={BTN_SECONDARY}>Go Back</button>
            <button type="button" disabled={busy} onClick={handleSaveWallet} className={BTN_PRIMARY}>
              {busy ? "Saving..." : walletName.trim() ? "Next" : "Skip"}
            </button>
          </div>
        )}
        {step === 3 && (
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setStep(2)} className={BTN_SECONDARY}>Go Back</button>
            <button type="button" disabled={busy} onClick={handleSaveBeneficiary} className={BTN_PRIMARY}>
              {busy ? "Saving..." : resolvedAcctName ? "Create Split Rule" : "Skip"}
            </button>
          </div>
        )}
        {step === 4 && (
          <button type="button" disabled={busy} onClick={handleSaveRule} className={`${BTN_PRIMARY} w-full`}>
            {busy ? "Activating..." : "Complete Setup & Launch Dashboard"}
          </button>
        )}
      </div>
    </Modal>
  );
}
