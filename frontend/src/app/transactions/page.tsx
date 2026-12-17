"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Search } from "lucide-react";
import { CustomerShell } from "@/components/layout/CustomerShell";
import { Modal } from "@/components/ui/Modal";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiFetch, downloadAuthorizedFile } from "@/lib/api";
import { formatDateTime, formatMoneyExact, formatShortDate } from "@/lib/format";
import type { TransactionOut } from "@/lib/types";

function TransactionsContent() {
  const searchParams = useSearchParams();
  const [filter, setFilter] = useState<"all" | "wallet" | "beneficiary">("all");
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [selectedTx, setSelectedTx] = useState<TransactionOut | null>(null);

  const { data: transactions = [], isLoading } = useQuery({
    queryKey: ["transactions", filter, search],
    queryFn: () => {
      const qs = new URLSearchParams({ destination_filter: filter, limit: "100" });
      if (search.trim()) qs.set("search", search.trim());
      return apiFetch<TransactionOut[]>(`/transactions?${qs.toString()}`);
    },
  });

  return (
    <CustomerShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#101828]">Transactions</h1>
            <p className="mt-1 text-xs text-[#667085]">Dashboard / Transactions</p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                void downloadAuthorizedFile(
                  `/transactions/statement.csv?destination_filter=${filter}`,
                  "paysplit-statement.csv",
                )
              }
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-xs font-semibold text-white hover:bg-[#2986C4]"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Export Statement CSV
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadAuthorizedFile(
                  `/transactions/statement.pdf?destination_filter=${filter}`,
                  "paysplit-statement.pdf",
                )
              }
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#d0d5dd] bg-white px-4 text-xs font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Export PDF
            </button>
          </div>
        </div>

        <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#101828]">Transaction & Splits History</h2>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#667085]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search transactions"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search reference or destination..."
                  className="h-9 rounded-xl border border-[#d0d5dd] pl-9 pr-3 text-xs"
                />
              </div>
              <div className="inline-flex rounded-xl border border-[#e4e4e4] p-1 text-xs">
                {[
                  { id: "all" as const, label: "All" },
                  { id: "wallet" as const, label: "Wallet" },
                  { id: "beneficiary" as const, label: "Beneficiary" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-lg px-3 py-1 ${
                      filter === f.id ? "bg-[#EBF6FE] font-semibold text-[#2986C4]" : "text-[#667085]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="h-48 animate-pulse rounded-xl bg-[#f5f5f5]" />
          ) : transactions.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-sm font-semibold text-[#101828]">No transactions found</p>
              <p className="mt-1 text-xs text-[#667085]">Incoming salary credits and split disbursements appear here.</p>
            </div>
          ) : (
            <div tabIndex={0} role="region" aria-labelledby="tx-history-caption" className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <caption id="tx-history-caption" className="visually-hidden">
                  Complete PaySplit ledger transaction history
                </caption>
                <thead>
                  <tr className="border-b border-[#e4e4e4] text-[#667085]">
                    <th scope="col" className="py-2.5 font-medium">Reference</th>
                    <th scope="col" className="py-2.5 font-medium">Destination</th>
                    <th scope="col" className="py-2.5 font-medium">Category</th>
                    <th scope="col" className="py-2.5 font-medium">Date</th>
                    <th scope="col" className="py-2.5 font-medium">Status</th>
                    <th scope="col" className="py-2.5 text-right font-medium">Amount</th>
                    <th scope="col" className="py-2.5 text-right font-medium">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2f4f7]">
                  {transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#fafafa]">
                      <td className="py-3 font-medium text-[#101828]">{tx.reference}</td>
                      <td className="py-3 text-[#475467]">{tx.destination_label}</td>
                      <td className="py-3 text-[#667085]">{tx.category_label}</td>
                      <td className="py-3 text-[#667085]">{formatShortDate(tx.created_at)}</td>
                      <td className="py-3"><StatusBadge status={tx.status} /></td>
                      <td className="py-3 text-right font-semibold tabular-nums text-[#101828]">
                        {formatMoneyExact(tx.amount_minor, tx.currency)}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedTx(tx)}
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
        </section>
      </div>

      {/* Transaction Details Drawer Modal (WhatsApp #9) */}
      <Modal
        open={Boolean(selectedTx)}
        onClose={() => setSelectedTx(null)}
        title="Transaction Details"
        maxWidthClass="max-w-[440px]"
      >
        {selectedTx && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#f5f7fa] p-5 text-center">
              <p className="text-xs font-medium text-[#667085]">Total Disbursed Amount</p>
              <p className="mt-1 text-3xl font-bold tabular-nums text-[#101828]">
                {formatMoneyExact(selectedTx.amount_minor, selectedTx.currency)}
              </p>
              <div className="mt-2">
                <StatusBadge status={selectedTx.status} />
              </div>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-[#f2f4f7] pb-2">
                <dt className="text-[#667085]">Recipient / Destination</dt>
                <dd className="font-semibold text-[#101828]">{selectedTx.destination_label}</dd>
              </div>
              <div className="flex justify-between border-b border-[#f2f4f7] pb-2">
                <dt className="text-[#667085]">Source</dt>
                <dd className="font-semibold text-[#101828]">{selectedTx.source_label}</dd>
              </div>
              <div className="flex justify-between border-b border-[#f2f4f7] pb-2">
                <dt className="text-[#667085]">Transaction Type</dt>
                <dd className="font-semibold capitalize text-[#101828]">
                  {selectedTx.tx_type.replaceAll("_", " ")}
                </dd>
              </div>
              <div className="flex justify-between border-b border-[#f2f4f7] pb-2">
                <dt className="text-[#667085]">Timestamp</dt>
                <dd className="font-semibold text-[#101828]">{formatDateTime(selectedTx.created_at)}</dd>
              </div>
              <div className="flex justify-between border-b border-[#f2f4f7] pb-2">
                <dt className="text-[#667085]">Settlement Reference</dt>
                <dd className="font-mono font-semibold text-[#101828]">{selectedTx.reference}</dd>
              </div>
              {selectedTx.failure_reason && (
                <div className="rounded-xl bg-[#fef3f2] p-2.5 text-[#d92d20]">
                  {selectedTx.failure_reason}
                </div>
              )}
            </dl>

            <button
              type="button"
              onClick={() =>
                void downloadAuthorizedFile(
                  `/transactions/${selectedTx.id}/receipt.pdf`,
                  `receipt-${selectedTx.reference}.pdf`,
                )
              }
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#d0d5dd] bg-white text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Export PDF Receipt
            </button>
          </div>
        )}
      </Modal>
    </CustomerShell>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#fbfdff]" />}>
      <TransactionsContent />
    </Suspense>
  );
}
