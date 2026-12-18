import type { ReactNode } from "react";

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Right-align in the table and in the card. */
  align?: "right";
  /** Card title on small screens (the first such column); shown above the other fields. */
  primary?: boolean;
  /** Rendered full width at the bottom of the card on small screens, without a label (e.g. actions). */
  footer?: boolean;
  /** Extra classes for the table cell. */
  className?: string;
};

// Literal class names so Tailwind keeps them.
const BREAKPOINT = {
  sm: { table: "hidden sm:block", cards: "sm:hidden" },
  md: { table: "hidden md:block", cards: "md:hidden" },
  lg: { table: "hidden lg:block", cards: "lg:hidden" },
} as const;

/**
 * A data table that stays readable on any screen: a real <table> (scrolling sideways if it must)
 * from `tableFrom` up, and a stacked card per row below it, so nothing overflows on phones.
 */
export function ResponsiveTable<T>({
  rows,
  columns,
  rowKey,
  caption,
  empty = "Nothing to show yet.",
  tableFrom = "md",
  minTableWidth,
  variant = "plain",
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  /** Read by screen readers; visually hidden. */
  caption: string;
  empty?: ReactNode;
  tableFrom?: keyof typeof BREAKPOINT;
  /** e.g. "min-w-[820px]" for wide tables that should scroll rather than squeeze. */
  minTableWidth?: string;
  /** "boxed": the admin design's white, bordered inner table (rows ~50px, light dividers). */
  variant?: "plain" | "boxed";
}) {
  const boxed = variant === "boxed";
  if (rows.length === 0) {
    return (
      <p
        className={`py-6 text-center text-xs text-[#667085] ${
          boxed ? "rounded-2xl border border-[#F1F1F1] bg-white" : ""
        }`}
      >
        {empty}
      </p>
    );
  }
  const bp = BREAKPOINT[tableFrom];
  const primary = columns.find((c) => c.primary);
  const footer = columns.filter((c) => c.footer);
  const fields = columns.filter((c) => c !== primary && !c.footer);

  return (
    <>
      <div
        className={`${bp.table} min-w-0 overflow-x-auto ${
          boxed ? "rounded-2xl border border-[#F1F1F1] bg-white" : ""
        }`}
      >
        <table className={`w-full text-left ${boxed ? "text-[13px]" : "text-xs"} ${minTableWidth ?? ""}`}>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr className={boxed ? "border-b border-[#F1F1F1] text-xs text-[#8C8C8C]" : "border-b border-[#e4e4e4] text-[#667085]"}>
              {columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={`${boxed ? "px-4 py-3 font-normal" : "py-2.5 pr-3 font-medium last:pr-0"} ${
                    c.align === "right" ? "text-right" : ""
                  }`}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={`divide-y ${boxed ? "divide-[#F1F1F1]" : "divide-[#f2f4f7]"}`}>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="hover:bg-[#fafafa]">
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`${boxed ? "h-[50px] px-4 py-2" : "py-3 pr-3 last:pr-0"} align-middle ${
                      c.align === "right" ? "text-right" : ""
                    } ${c.className ?? ""}`}
                  >
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul
        aria-label={caption}
        className={`${bp.cards} divide-y ${
          boxed ? "divide-[#F1F1F1] rounded-2xl border border-[#F1F1F1] bg-white px-4" : "divide-[#f2f4f7]"
        }`}
      >
        {rows.map((row) => (
          <li key={rowKey(row)} className={`min-w-0 ${boxed ? "py-3.5" : "py-3.5 first:pt-1 last:pb-1"}`}>
            {primary && <div className="mb-2 min-w-0 break-words text-xs">{primary.cell(row)}</div>}
            <dl className="space-y-1.5 text-xs">
              {fields.map((c) => (
                <div key={c.key} className="flex min-w-0 items-start justify-between gap-3">
                  <dt className="shrink-0 text-[#667085]">{c.header}</dt>
                  <dd className="min-w-0 break-words text-right text-[#101828] [overflow-wrap:anywhere]">{c.cell(row)}</dd>
                </div>
              ))}
            </dl>
            {footer.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                {footer.map((c) => (
                  <div key={c.key}>{c.cell(row)}</div>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
