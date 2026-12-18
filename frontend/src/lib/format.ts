const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: "₦",
  USD: "$",
  GBP: "£",
  EUR: "€",
  GHS: "₵",
  KES: "KSh ",
  ZAR: "R",
};

export function currencySymbol(currency = "NGN"): string {
  return CURRENCY_SYMBOLS[currency.toUpperCase()] ?? `${currency} `;
}

export function formatMoney(minorUnits: number, currency = "NGN", decimals = 0): string {
  const sym = currencySymbol(currency);
  const major = (minorUnits || 0) / 100;
  return `${sym}${major.toLocaleString("en-NG", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatMoneyExact(minorUnits: number, currency = "NGN"): string {
  const hasCents = Math.abs(minorUnits) % 100 !== 0;
  return formatMoney(minorUnits, currency, hasCents ? 2 : 0);
}

export function formatRuleValue(
  method: "fixed" | "percentage",
  value: number,
  currency = "NGN",
): string {
  if (method === "percentage") {
    const pct = value / 100;
    return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
  }
  return formatMoneyExact(value, currency);
}

export function formatOrdinalDay(day: number | null | undefined): string {
  if (!day) return "Not set";
  const mod100 = day % 100;
  let suffix = "th";
  if (mod100 < 11 || mod100 > 13) {
    if (day % 10 === 1) suffix = "st";
    else if (day % 10 === 2) suffix = "nd";
    else if (day % 10 === 3) suffix = "rd";
  }
  return `${day}${suffix} of month`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function maskAccount(num: string | null | undefined): string {
  if (!num) return "Not provisioned";
  const clean = num.trim();
  if (clean.length <= 4) return clean;
  return `${"*".repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

/** "Nov 21, 2025 | 12:00PM" (admin activity tables). */
export function formatDateBar(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const time = d
    .toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true })
    .replace(" ", "");
  return `${date} | ${time}`;
}

/** "2026-02-14" in local time. */
export function formatIsoDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
