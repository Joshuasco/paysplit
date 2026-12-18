"use client";

import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Accessible name for the group, e.g. "6-digit verification code". */
  label?: string;
}

/**
 * Segmented one-time-code input (Figma "Please check your email": six square boxes).
 * Typing advances to the next box, Backspace steps back, a pasted code fills every box,
 * and the first box keeps `autocomplete="one-time-code"` so mobile auto-fill still works.
 */
export function OtpInput({
  value,
  onChange,
  length = 6,
  autoFocus = false,
  disabled = false,
  label = "Verification code",
}: OtpInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  // The code is a fixed-position string: an empty box in the middle is a space, so clearing
  // one box never shifts the digits after it. Trailing empties are trimmed.
  // Kept in a ref updated synchronously: keystrokes can arrive before React re-renders.
  const current = useRef(value);
  current.current = value;
  const digits = Array.from({ length }, (_, i) => (value[i] ?? "").trim());

  const commit = (cells: string[]) => {
    const next = cells.map((c) => c || " ").join("").replace(/\s+$/, "");
    current.current = next;
    onChange(next);
  };
  const cells = () => Array.from({ length }, (_, i) => (current.current[i] ?? "").trim());

  const focusBox = (index: number) => {
    const box = refs.current[Math.max(0, Math.min(length - 1, index))];
    box?.focus();
    box?.select();
  };

  const setFrom = (index: number, incoming: string) => {
    const clean = incoming.replace(/\D/g, "");
    if (!clean) return;
    const next = cells();
    // One keystroke fills this box; a pasted or auto-filled code spreads across the boxes from here.
    clean
      .slice(0, length - index)
      .split("")
      .forEach((d, k) => {
        next[index + k] = d;
      });
    commit(next);
    focusBox(Math.min(index + clean.length, length - 1));
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    const next = cells();
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      if (next[index]) {
        next[index] = "";
        commit(next);
      } else if (e.key === "Backspace" && index > 0) {
        next[index - 1] = "";
        commit(next);
        focusBox(index - 1);
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusBox(index - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      focusBox(index + 1);
    }
  };

  const handlePaste = (index: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    setFrom(index, e.clipboardData.getData("text"));
  };

  return (
    <div role="group" aria-label={label} className="flex w-full justify-center gap-2 min-[480px]:gap-[10px]">
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="\d*"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          maxLength={i === 0 ? length : 1}
          aria-label={`Digit ${i + 1} of ${length}`}
          value={digit}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          // Fill boxes in order: clicking past the end of the code jumps to the next box to fill.
          onFocus={(e) => {
            if (i > current.current.length) focusBox(current.current.length);
            else e.currentTarget.select();
          }}
          onChange={(e) => setFrom(i, e.target.value)}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onPaste={(e) => handlePaste(i, e)}
          className="aspect-square min-w-0 max-w-[60px] flex-1 rounded-lg border border-[#EAECF0] bg-white text-center text-xl text-[#101828] tabular-nums outline-none transition-colors selection:bg-transparent focus:border-[#99D3FA] focus:ring-4 focus:ring-[#33A7F5]/15 disabled:opacity-60 min-[400px]:text-2xl"
        />
      ))}
    </div>
  );
}
