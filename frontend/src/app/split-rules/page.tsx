"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Edit3, PauseCircle, PlayCircle, Plus, Search, Trash2 } from "lucide-react";
import { CustomerShell } from "@/components/layout/CustomerShell";
import { Modal } from "@/components/ui/Modal";
import { PrioritySelect } from "@/components/ui/PrioritySlider";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { computeRequestedMinor } from "@/lib/allocation-preview";
import { formatMoney, formatRuleValue, formatShortDate } from "@/lib/format";
import type {
  AllocationMethod,
  BeneficiaryOut,
  DestinationType,
  SplitExecutionOut,
  SplitRuleOut,
  WalletOut,
} from "@/lib/types";

const BAR_COLORS = ["#06141E", "#19527A", "#33A7F5", "#70C4F8", "#9E77ED", "#34C759"];

export default function SplitRulesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isVerified = user?.kyc_status === "approved";
  const cur = user?.default_currency || "NGN";

  const [filter, setFilter] = useState<"all" | "active" | "paused">("all");
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<SplitRuleOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Rule Form state
  const [name, setName] = useState("");
  const [priority, setPriority] = useState(1);
  const [destType, setDestType] = useState<DestinationType>("wallet");
  const [destId, setDestId] = useState("");
  const [method, setMethod] = useState<AllocationMethod>("fixed");
  const [valueInput, setValueInput] = useState("");

  const { data: rules = [] } = useQuery({
    queryKey: ["split-rules", filter],
    queryFn: () => apiFetch<SplitRuleOut[]>(`/splits/rules?status_filter=${filter}`),
    enabled: isVerified,
  });

  const { data: wallets = [] } = useQuery({
    queryKey: ["wallets"],
    queryFn: () => apiFetch<WalletOut[]>("/destinations/wallets"),
    enabled: isVerified,
  });

  const { data: beneficiaries = [] } = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () => apiFetch<BeneficiaryOut[]>("/destinations/beneficiaries"),
    enabled: isVerified,
  });

  const { data: executions = [] } = useQuery({
    queryKey: ["split-executions"],
    queryFn: () => apiFetch<SplitExecutionOut[]>("/splits/executions"),
    enabled: isVerified,
  });

  const baselineMinor = user?.monthly_salary_minor || 85_000_000;
  const activeRules = rules.filter((r) => r.status === "active");
  const ruleAmounts = activeRules.map((r) => ({
    rule: r,
    minor: computeRequestedMinor(baselineMinor, r.allocation_method, r.allocation_value),
  }));
  const totalAllocatedMinor = ruleAmounts.reduce((sum, x) => sum + x.minor, 0);
  const remainderMinor = Math.max(0, baselineMinor - totalAllocatedMinor);
  const allocPct = baselineMinor > 0 ? Math.min(100, Math.round((totalAllocatedMinor / baselineMinor) * 100)) : 0;

  const refreshRules = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["split-rules"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["wallets"] }),
      queryClient.invalidateQueries({ queryKey: ["beneficiaries"] }),
    ]);
  };

  const openCreateModal = () => {
    setEditingRule(null);
    setName("");
    setPriority(Math.min(10, rules.length + 1));
    setDestType("wallet");
    setDestId(wallets[0]?.id || "");
    setMethod("fixed");
    setValueInput("");
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (rule: SplitRuleOut) => {
    setEditingRule(rule);
    setName(rule.name);
    setPriority(rule.priority);
    setDestType(rule.destination_type);
    setDestId(rule.destination_id);
    setMethod(rule.allocation_method);
    setValueInput(String(rule.allocation_value / 100));
    setError(null);
    setModalOpen(true);
  };

  const handleSubmitRule = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const numeric = Number(valueInput.replace(/,/g, ""));
      const allocation_value = Math.round(numeric * 100);
      if (editingRule) {
        await apiFetch(`/splits/rules/${editingRule.id}`, {
          method: "PATCH",
          body: {
            name: name.trim(),
            allocation_method: method,
            allocation_value,
            priority,
          },
        });
      } else {
        await apiFetch("/splits/rules", {
          method: "POST",
          body: {
            name: name.trim(),
            destination_type: destType,
            destination_id: destId,
            allocation_method: method,
            allocation_value,
            priority,
            activate: true,
          },
        });
      }
      setModalOpen(false);
      await refreshRules();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not save split rule.");
    } finally {
      setBusy(false);
    }
  };

  const toggleRuleStatus = async (rule: SplitRuleOut) => {
    const nextStatus = rule.status === "active" ? "paused" : "active";
    await apiFetch(`/splits/rules/${rule.id}`, {
      method: "PATCH",
      body: { status: nextStatus },
    });
    await refreshRules();
  };

  const deleteRule = async (ruleId: string) => {
    await apiFetch(`/splits/rules/${ruleId}`, { method: "DELETE" });
    await refreshRules();
  };

  if (!isVerified) {
    return (
      <CustomerShell>
        <div className="mx-auto max-w-[960px] px-4 py-12 md:px-8">
          <div className="rounded-2xl border border-[#e4e4e4] bg-white p-8 text-center shadow-xs">
            <h1 className="text-2xl font-bold text-[#101828]">Split Rules Locked Pending KYC</h1>
            <p className="mt-2 text-sm text-[#667085]">
              Verify your identity to configure automated priority-ordered split rules.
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
            <h1 className="text-2xl font-bold text-[#101828]">Split Rules</h1>
            <p className="mt-1 text-xs text-[#667085]">Dashboard / Split Rules</p>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add New Rule
          </button>
        </div>

        {/* Baseline & Stacked Allocation Bar Card (WhatsApp #16 / #19) */}
        <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <p className="text-xs font-medium text-[#667085]">Monthly Salary Baseline</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[#101828]">
                {formatMoney(baselineMinor, cur)}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-[#667085]">Total Allocated</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[#2986C4]">
                {formatMoney(totalAllocatedMinor, cur)}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-[#667085]">Spend Account Remainder</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[#0f9523]">
                {formatMoney(remainderMinor, cur)}
              </p>
            </div>
          </div>

          <div className="mt-5">
            <p className="mb-2 text-xs font-semibold text-[#101828]">
              Allocation Progress: {allocPct}% of Salary
            </p>
            <div className="flex h-4 w-full overflow-hidden rounded-full bg-[#e4e7ec]">
              {ruleAmounts.map((item, idx) => {
                const widthPct = baselineMinor > 0 ? Math.max(2, (item.minor / baselineMinor) * 100) : 0;
                return (
                  <div
                    key={item.rule.id}
                    title={`${item.rule.name}: ${formatMoney(item.minor, cur)}`}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: BAR_COLORS[idx % BAR_COLORS.length],
                    }}
                  />
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-4 text-xs text-[#475467]">
              {ruleAmounts.map((item, idx) => (
                <span key={item.rule.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: BAR_COLORS[idx % BAR_COLORS.length] }}
                  />
                  {item.rule.name}
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#e4e7ec]" />
                Spend Balance
              </span>
            </div>
          </div>
        </section>

        {/* All Salary Rules Table */}
        <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#101828]">All Salary Rules</h2>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#667085]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search split rules"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search rules..."
                  className="h-9 rounded-xl border border-[#d0d5dd] pl-9 pr-3 text-xs"
                />
              </div>
              <div className="inline-flex rounded-xl border border-[#e4e4e4] p-1 text-xs">
                {(["all", "active", "paused"] as const).map((f) => (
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

          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#e4e4e4] text-[#667085]">
                  <th scope="col" className="py-2.5 font-medium">Priority</th>
                  <th scope="col" className="py-2.5 font-medium">Rule Name</th>
                  <th scope="col" className="py-2.5 font-medium">Destination</th>
                  <th scope="col" className="py-2.5 font-medium">Method</th>
                  <th scope="col" className="py-2.5 font-medium">Status</th>
                  <th scope="col" className="py-2.5 font-medium">Allocated This Month</th>
                  <th scope="col" className="py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2f4f7]">
                {rules
                  .filter((r) =>
                    `${r.name} ${r.destination_label}`.toLowerCase().includes(search.toLowerCase()),
                  )
                  .map((r) => (
                    <tr key={r.id} className="hover:bg-[#fafafa]">
                      <td className="py-3 font-bold text-[#2986C4]">#{r.priority}</td>
                      <td className="py-3 font-semibold text-[#101828]">{r.name}</td>
                      <td className="py-3 text-[#475467]">{r.destination_label}</td>
                      <td className="py-3 tabular-nums text-[#101828]">
                        {formatRuleValue(r.allocation_method, r.allocation_value, cur)}
                      </td>
                      <td className="py-3"><StatusBadge status={r.status} /></td>
                      <td className="py-3 font-semibold tabular-nums text-[#101828]">
                        {formatMoney(r.allocated_this_month_minor, cur)}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void toggleRuleStatus(r)}
                            aria-label={r.status === "active" ? `Pause ${r.name}` : `Resume ${r.name}`}
                            className="rounded-lg border border-[#e4e4e4] p-1.5 text-[#475467] hover:bg-[#f5f5f5]"
                          >
                            {r.status === "active" ? (
                              <PauseCircle className="h-4 w-4" />
                            ) : (
                              <PlayCircle className="h-4 w-4 text-[#0f9523]" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(r)}
                            aria-label={`Edit ${r.name}`}
                            className="rounded-lg border border-[#e4e4e4] p-1.5 text-[#475467] hover:bg-[#f5f5f5]"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteRule(r.id)}
                            aria-label={`Delete ${r.name}`}
                            className="rounded-lg border border-[#fecdca] p-1.5 text-[#d92d20] hover:bg-[#fef3f2]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Execution History Section (FR-20) */}
        <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
          <h2 className="mb-4 text-base font-bold text-[#101828]">Recent Split Executions</h2>
          {executions.length === 0 ? (
            <p className="text-xs text-[#667085]">No split executions recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {executions.slice(0, 5).map((ex) => (
                <div key={ex.id} className="rounded-xl border border-[#e4e4e4] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-[#101828]">{ex.reference}</span>
                      <span className="ml-2 text-[#667085]">
                        {ex.trigger_type.replace("_", " ")} · {formatShortDate(ex.created_at)}
                      </span>
                    </div>
                    <StatusBadge status={ex.status} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-4 text-xs text-[#475467]">
                    <span>Wallets: <strong className="tabular-nums text-[#101828]">{formatMoney(ex.total_allocated_wallets_minor, ex.currency)}</strong></span>
                    <span>Beneficiaries: <strong className="tabular-nums text-[#101828]">{formatMoney(ex.total_transferred_beneficiaries_minor, ex.currency)}</strong></span>
                    <span>Remaining: <strong className="tabular-nums text-[#101828]">{formatMoney(ex.remaining_salary_minor, ex.currency)}</strong></span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Create / Edit Split Rule Modal (WhatsApp #14) */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingRule ? "Update Split Rule" : "Create Split Rule"}
        subtitle="Configure automatic distribution of incoming funds."
        maxWidthClass="max-w-[540px]"
      >
        {error && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmitRule} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="rule-name" className="mb-1 block text-sm font-medium text-[#344054]">
                Rule Name *
              </label>
              <input
                id="rule-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Monthly Rent Reserve"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <PrioritySelect id="rule-priority" value={priority} onChange={setPriority} />
          </div>

          {!editingRule && (
            <>
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-[#344054]">Destination Type *</legend>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { val: "wallet" as const, label: "Move to Wallet", sub: "Internal savings/budget" },
                    { val: "beneficiary" as const, label: "Send to Beneficiary", sub: "External bank payout" },
                  ].map((opt) => (
                    <label
                      key={opt.val}
                      className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${
                        destType === opt.val ? "border-[#33A7F5] bg-[#EBF6FE]/50" : "border-[#e4e4e4]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="rule-dest-type"
                        checked={destType === opt.val}
                        onChange={() => {
                          setDestType(opt.val);
                          setDestId(
                            opt.val === "wallet"
                              ? wallets[0]?.id || ""
                              : beneficiaries[0]?.id || "",
                          );
                        }}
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
                <label htmlFor="rule-dest-id" className="mb-1 block text-sm font-medium text-[#344054]">
                  {destType === "wallet" ? "Select Wallet *" : "Select Beneficiary *"}
                </label>
                <select
                  id="rule-dest-id"
                  required
                  value={destId}
                  onChange={(e) => setDestId(e.target.value)}
                  className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
                >
                  <option value="">Choose destination...</option>
                  {destType === "wallet"
                    ? wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({formatMoney(w.available_balance_minor, w.currency)})
                        </option>
                      ))
                    : beneficiaries.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.bank_name})
                        </option>
                      ))}
                </select>
              </div>
            </>
          )}

          <div>
            <span className="mb-1.5 block text-sm font-medium text-[#344054]">Allocation Method & Value *</span>
            <div className="mb-2 inline-flex rounded-xl border border-[#e4e4e4] p-1">
              <button
                type="button"
                onClick={() => setMethod("fixed")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  method === "fixed" ? "bg-[#33A7F5] text-white" : "text-[#475467]"
                }`}
              >
                Fix Amount ({cur})
              </button>
              <button
                type="button"
                onClick={() => setMethod("percentage")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  method === "percentage" ? "bg-[#33A7F5] text-white" : "text-[#475467]"
                }`}
              >
                Percentage (%)
              </button>
            </div>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Rule allocation amount or percentage"
              required
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder={method === "fixed" ? "e.g. 50000" : "e.g. 20"}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
          >
            {busy ? "Saving..." : editingRule ? "Save Split Rule" : "Activate Split Rule"}
          </button>
        </form>
      </Modal>
    </CustomerShell>
  );
}
