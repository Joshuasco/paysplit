"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { BankInfo } from "@/lib/types";

interface BankComboboxProps {
  id: string;
  banks: BankInfo[];
  /** Selected bank code ("" when none). */
  value: string;
  onChange: (code: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  /** Size/shape classes for the input (height, radius, border colour). */
  inputClassName?: string;
}

const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const initials = (s: string) =>
  normalise(s)
    .split(" ")
    .map((w) => w[0])
    .join("");

/** Rank: name starts with query > a word starts with it > contains it > initials match ("gtb"). */
function filterBanks(banks: BankInfo[], query: string): BankInfo[] {
  const q = normalise(query);
  if (!q) return banks;
  const scored: Array<{ bank: BankInfo; score: number }> = [];
  for (const bank of banks) {
    const name = normalise(bank.name);
    let score = -1;
    if (name.startsWith(q)) score = 0;
    else if (name.split(" ").some((w) => w.startsWith(q))) score = 1;
    else if (name.includes(q)) score = 2;
    else if (!q.includes(" ") && initials(bank.name).startsWith(q)) score = 3;
    if (score >= 0) scored.push({ bank, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.bank.name.localeCompare(b.bank.name)).map((s) => s.bank);
}

/**
 * Searchable bank picker (ARIA 1.2 combobox with a listbox popup).
 * Typing filters the list as you type; arrows move, Enter selects, Escape closes.
 */
export function BankCombobox({
  id,
  banks,
  value,
  onChange,
  placeholder = "e.g Access bank",
  required = false,
  disabled = false,
  loading = false,
  className = "",
  inputClassName = "h-11 rounded-xl border-[#d0d5dd]",
}: BankComboboxProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selected = banks.find((b) => b.code === value) ?? null;
  const [query, setQuery] = useState(selected?.name ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  // Show the selected bank's name whenever the selection changes from outside (e.g. form reset).
  useEffect(() => {
    if (!open) setQuery(selected?.name ?? "");
  }, [selected?.name, open]);

  const results = useMemo(
    () => filterBanks(banks, open && query !== (selected?.name ?? "") ? query : ""),
    [banks, query, open, selected?.name],
  );

  // A typed name that was not picked from the list is not a valid selection.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.setCustomValidity(query.trim() && !selected ? "Select your bank from the list." : "");
  }, [query, selected]);

  useEffect(() => {
    if (!open) return;
    const option = listRef.current?.children[active] as HTMLElement | undefined;
    option?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (bank: BankInfo) => {
    onChange(bank.code);
    setQuery(bank.name);
    setOpen(false);
  };

  const close = () => {
    setOpen(false);
    // Leaving the field restores the selected name; unmatched text is discarded.
    setQuery(selected?.name ?? "");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (open && results[active]) {
        e.preventDefault();
        choose(results[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation(); // keep the surrounding dialog open
        close();
      }
    }
  };

  return (
    <div className={`relative ${className}`}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        required={required}
        disabled={disabled}
        placeholder={loading ? "Loading banks..." : placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          // The current selection stays until another bank is picked; Escape or leaving the
          // field restores its name.
        }}
        onFocus={(e) => {
          e.currentTarget.select();
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
        className={`${inputClassName} w-full border bg-white pl-3.5 pr-10 text-sm text-[#101828] placeholder:text-[#98a2b3] disabled:bg-[#f5f5f5]`}
      />
      <ChevronDown
        aria-hidden="true"
        className={`pointer-events-none absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-[#475467] transition-transform ${open ? "rotate-180" : ""}`}
      />
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Banks"
          className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-[#e4e4e4] bg-white py-1 shadow-lg"
        >
          {results.length === 0 ? (
            <li role="presentation" className="px-3.5 py-2.5 text-sm text-[#667085]">
              {loading ? "Loading banks..." : banks.length === 0 ? "No banks available." : `No bank matches "${query}".`}
            </li>
          ) : (
            results.map((bank, i) => (
              <li
                key={bank.code}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={bank.code === value}
                // mousedown (not click) so the input's blur does not close the list first
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(bank);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-sm text-[#101828] ${
                  i === active ? "bg-[#F0F8FE]" : ""
                }`}
              >
                <span className="truncate">{bank.name}</span>
                {bank.code === value && <Check className="h-4 w-4 shrink-0 text-[#33A7F5]" aria-hidden="true" />}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
