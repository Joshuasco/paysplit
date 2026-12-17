"use client";

export function PrioritySelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-sm font-medium text-[#344054]">
          Priority (1 = Highest)
        </label>
        <span className="rounded-md bg-[#EBF6FE] px-2 py-0.5 text-xs font-semibold text-[#2986C4]">
          Priority {value}
        </span>
      </div>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm text-[#101828]"
      >
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => (
          <option key={p} value={p}>
            {p} {p === 1 ? "(Highest priority)" : p === 10 ? "(Lowest priority)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}
