"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";

export type AccountLookup =
  | { status: "idle"; name: ""; error: null }
  | { status: "checking"; name: ""; error: null }
  | { status: "found"; name: string; error: null }
  | { status: "error"; name: ""; error: string };

const IDLE: AccountLookup = { status: "idle", name: "", error: null };

/**
 * Bank account name enquiry (FR-08). Runs automatically once a bank is chosen and the account
 * number has 10 digits; any change starts a fresh lookup and an out-of-date reply is ignored.
 * An incomplete or changed number clears the previous result, so a name can never sit next to
 * an account number it was not looked up for.
 */
export function useAccountLookup(bankCode: string, accountNumber: string, enabled = true): AccountLookup {
  const [state, setState] = useState<AccountLookup>(IDLE);

  useEffect(() => {
    if (!enabled || !bankCode || !/^\d{10}$/.test(accountNumber)) {
      setState(IDLE);
      return;
    }
    let current = true;
    setState({ status: "checking", name: "", error: null });
    apiFetch<{ account_name: string }>(
      `/destinations/banks/resolve?bank_code=${encodeURIComponent(bankCode)}&account_number=${encodeURIComponent(accountNumber)}`,
    )
      .then((res) => {
        if (!current) return;
        const name = (res.account_name || "").trim();
        setState(
          name
            ? { status: "found", name, error: null }
            : { status: "error", name: "", error: "No account name was returned. Check the bank and account number." },
        );
      })
      .catch((err: unknown) => {
        if (!current) return;
        let error = "We couldn't verify this account. Please try again.";
        if (err instanceof ApiError) {
          if (err.status === 404) error = "Account not found. Check the bank and account number.";
          else if (err.status === 429) error = "Too many lookups. Wait a minute and try again.";
          else if (err.detail) error = err.detail;
        }
        setState({ status: "error", name: "", error });
      });
    return () => {
      current = false;
    };
  }, [bankCode, accountNumber, enabled]);

  return state;
}

/**
 * Keeps a name field pre-filled with the looked-up account name (D3) while leaving it editable:
 * the field follows new lookups only while it is empty or still holds the last auto-filled name.
 */
export function usePrefillFromLookup(lookupName: string, setValue: (update: (prev: string) => string) => void) {
  const lastAuto = useRef("");
  useEffect(() => {
    const previousAuto = lastAuto.current;
    lastAuto.current = lookupName;
    // A cleared lookup (number edited, not found) also clears a name that was only auto-filled.
    setValue((prev) => (!prev.trim() || (previousAuto && prev === previousAuto) ? lookupName : prev));
  }, [lookupName, setValue]);
}
