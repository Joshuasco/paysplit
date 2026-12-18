"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";

/** Page title in regular weight with a "Dashboard / …" breadcrumb (admin designs). */
export function AdminPageHeading({
  title,
  crumbs,
}: {
  title: string;
  crumbs: Array<{ label: string; href?: string }>;
}) {
  return (
    <div>
      <h1 className="text-2xl font-normal text-[#101828]">{title}</h1>
      <nav aria-label="Breadcrumb" className="mt-2">
        <ol className="flex flex-wrap items-center gap-1.5 text-[13px]">
          {crumbs.map((c, i) => (
            <li key={c.label} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && (
                <span aria-hidden="true" className="text-[#A3A3A3]">
                  /
                </span>
              )}
              {c.href ? (
                <Link href={c.href} className="text-[#33A7F5] hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span aria-current="page" className="text-[#667085] [overflow-wrap:anywhere]">
                  {c.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}

export function SearchPill({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <label className="relative block w-full sm:w-[150px]">
      <span className="visually-hidden">{label}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C8C8C]" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search"
        className="h-9 w-full rounded-xl border border-[#EFEFEF] bg-[#F9F9F9] pl-9 pr-3 text-[13px] text-[#101828] placeholder:text-[#8C8C8C] focus:border-[#33A7F5] focus:outline-none"
      />
    </label>
  );
}

export function SegmentedFilter<V extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: V; label: string }>;
  value: V;
  onChange: (v: V) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-xl bg-[#F4F4F4] p-1 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 ${
            value === o.value ? "bg-white font-medium text-[#101828] shadow-xs" : "text-[#475467] hover:text-[#101828]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Outer white shell › grey card with the title and tools › content › footer (admin designs). */
export function DataSection({
  title,
  tools,
  footer,
  children,
}: {
  title: string;
  tools?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-3xl border border-[#EFF0F1] bg-white p-2 sm:p-3">
      <div className="min-w-0 rounded-2xl bg-[#F9F9F9] p-2 sm:p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1 pt-1">
          <h2 className="text-base font-normal text-[#101828]">{title}</h2>
          {tools && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{tools}</div>}
        </div>
        {children}
        {footer && <div className="mt-3 px-1 pb-1">{footer}</div>}
      </div>
    </section>
  );
}

/** Client-side paging over rows already loaded. Resets to page 1 when `resetKey` changes. */
export function usePaged<T>(rows: T[], pageSize: number, resetKey: string) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  const slice = useMemo(
    () => rows.slice((current - 1) * pageSize, current * pageSize),
    [rows, current, pageSize],
  );
  return { page: current, pages, setPage, slice };
}

function pageList(page: number, pages: number): Array<number | "gap"> {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: Array<number | "gap"> = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(pages - 1, page + 1);
  if (start > 2) out.push("gap");
  for (let i = start; i <= end; i++) out.push(i);
  if (end < pages - 1) out.push("gap");
  out.push(pages);
  return out;
}

/** "Showing X of Y …" on the left, numbered pages on the right (black circle = current). */
export function SectionFooter({
  shown,
  total,
  noun,
  page,
  pages,
  onPage,
}: {
  shown: number;
  total: number;
  noun: string;
  page?: number;
  pages?: number;
  onPage?: (p: number) => void;
}) {
  const paged = page !== undefined && pages !== undefined && pages > 1 && onPage;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#8C8C8C]">
      <p>
        Showing {shown} of {total.toLocaleString("en-US")} {noun}
      </p>
      {paged && (
        <nav aria-label="Pagination" className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#475467] hover:bg-[#EDEDED] disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          {pageList(page, pages).map((p, i) =>
            p === "gap" ? (
              <span key={`gap-${i}`} className="px-1 text-[#475467]">
                …
              </span>
            ) : (
              <button
                key={p}
                type="button"
                aria-current={p === page ? "page" : undefined}
                onClick={() => onPage(p)}
                className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1 tabular-nums ${
                  p === page ? "bg-black text-white" : "text-[#475467] hover:bg-[#EDEDED]"
                }`}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#475467] shadow-xs hover:bg-[#EDEDED] disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}

/** Small bordered chip for categories (white with a light border). */
export function CategoryChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-md border border-[#E4E4E4] bg-white px-2 py-0.5 text-xs text-[#101828]">
      {children}
    </span>
  );
}

/** Small green/amber/red status chip used in the admin tables. */
export function SoftBadge({ status, label }: { status: string; label?: string }) {
  const s = status.toLowerCase();
  const tone = ["success", "approved", "verified", "active", "completed"].includes(s)
    ? "bg-[#EEF5F0] text-[#0F9523]"
    : ["failed", "rejected", "reversed", "action_required", "re_verification_required"].includes(s)
      ? "bg-[#FEF3F2] text-[#D92D20]"
      : "bg-[#FFF6ED] text-[#C25900]";
  const text =
    label ??
    (s === "approved" ? "Approved" : s === "not_started" ? "Not started" : s.replaceAll("_", " "));
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium capitalize ${tone}`}>
      {text}
    </span>
  );
}
