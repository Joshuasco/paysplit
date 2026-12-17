"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, HelpCircle } from "lucide-react";
import { CustomerShell } from "@/components/layout/CustomerShell";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { formatMoney, formatShortDate } from "@/lib/format";
import type { DashboardOut, NotificationPrefsOut } from "@/lib/types";

export default function ProfilePage() {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();

  const [firstName, setFirstName] = useState(user?.first_name || "");
  const [lastName, setLastName] = useState(user?.last_name || "");
  const [phone, setPhone] = useState(user?.phone_number || "");

  const [employer, setEmployer] = useState(user?.employer_name || "");
  const [salaryAmount, setSalaryAmount] = useState(
    user?.monthly_salary_minor ? String(user.monthly_salary_minor / 100) : "",
  );
  const [paydayDay, setPaydayDay] = useState<number>(user?.expected_salary_day || 25);

  const [notifTab, setNotifTab] = useState<"push" | "sms" | "email">("email");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  const [copiedId, setCopiedId] = useState(false);
  const [copiedAcct, setCopiedAcct] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    setFirstName(user.first_name);
    setLastName(user.last_name);
    setPhone(user.phone_number || "");
    setEmployer(user.employer_name || "");
    setSalaryAmount(user.monthly_salary_minor ? String(user.monthly_salary_minor / 100) : "");
    setPaydayDay(user.expected_salary_day || 25);
  }, [user]);

  const { data: dash } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch<DashboardOut>("/dashboard"),
  });

  const { data: prefs } = useQuery({
    queryKey: ["notification-prefs"],
    queryFn: () => apiFetch<NotificationPrefsOut>("/notifications/preferences"),
  });

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/profile", {
        method: "PATCH",
        body: {
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          phone_number: phone.trim() || null,
        },
      });
      await refreshUser();
      setMessage("Personal details updated.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not update profile.");
    } finally {
      setBusy(false);
    }
  };

  const saveSalarySource = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      const major = Number(salaryAmount.replace(/,/g, ""));
      await apiFetch("/profile/salary-source", {
        method: "PATCH",
        body: {
          employer_name: employer.trim() || null,
          monthly_salary_minor: major > 0 ? Math.round(major * 100) : null,
          expected_salary_day: paydayDay,
        },
      });
      await refreshUser();
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setMessage("Salary income source saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not update salary source.");
    } finally {
      setBusy(false);
    }
  };

  const togglePref = async (key: keyof NotificationPrefsOut, val: boolean) => {
    await apiFetch("/notifications/preferences", {
      method: "PATCH",
      body: { [key]: val },
    });
    await queryClient.invalidateQueries({ queryKey: ["notification-prefs"] });
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      if (user?.has_password) {
        await apiFetch("/auth/change-password", {
          method: "POST",
          body: {
            current_password: currentPw,
            new_password: newPw,
            confirm_password: confirmPw,
          },
        });
      } else {
        await apiFetch("/auth/set-password", {
          method: "POST",
          body: { new_password: newPw, confirm_password: confirmPw },
        });
      }
      await refreshUser();
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
      setMessage("Password saved successfully.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Password update failed.");
    } finally {
      setBusy(false);
    }
  };

  const initials = `${user?.first_name?.[0] ?? "P"}${user?.last_name?.[0] ?? ""}`.toUpperCase();

  return (
    <CustomerShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 md:px-8">
        <div>
          <h1 className="text-2xl font-bold text-[#101828]">Profile & Setting</h1>
          <p className="mt-1 text-xs text-[#667085]">Dashboard / Profile & Setting</p>
        </div>

        {message && (
          <div role="status" className="rounded-xl border border-[#bbf0cc] bg-[#eafaf0] px-4 py-3 text-sm text-[#0f9523]">
            {message}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-sm text-[#d92d20]">
            {error}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Column (WhatsApp #18 / #23) */}
          <aside className="space-y-5 lg:col-span-4">
            <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <div className="flex items-center gap-3.5">
                <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-[#0F324A] text-lg font-bold text-white">
                  {initials}
                </span>
                <div>
                  <p className="text-base font-bold text-[#101828]">
                    {user?.first_name} {user?.last_name}
                  </p>
                  <p className="text-xs font-medium text-[#2986C4]">
                    {user?.kyc_status === "approved" ? "Tier 2 · Verified" : "Tier 1 · Complete KYC"}
                  </p>
                </div>
              </div>

              <dl className="mt-5 space-y-2 border-t border-[#f2f4f7] pt-4 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-[#667085]">Account ID:</dt>
                  <dd className="inline-flex items-center gap-1 font-mono font-semibold text-[#101828]">
                    {user?.id.slice(0, 12).toUpperCase()}
                    <button
                      type="button"
                      onClick={async () => {
                        if (!user?.id) return;
                        await navigator.clipboard.writeText(user.id);
                        setCopiedId(true);
                        setTimeout(() => setCopiedId(false), 1500);
                      }}
                      aria-label="Copy account ID"
                    >
                      {copiedId ? <Check className="h-3.5 w-3.5 text-[#0f9523]" /> : <Copy className="h-3.5 w-3.5 text-[#667085]" />}
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#667085]">Member since:</dt>
                  <dd className="font-semibold text-[#101828]">{formatShortDate(user?.created_at)}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <p className="text-xs font-semibold text-[#667085]">Account Details</p>
              <div className="mt-2 flex items-center justify-between">
                <p className="text-2xl font-bold tabular-nums text-[#101828]">
                  {dash?.salary_account?.account_number || "Pending KYC"}
                </p>
                {dash?.salary_account?.account_number && (
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(dash.salary_account!.account_number!);
                      setCopiedAcct(true);
                      setTimeout(() => setCopiedAcct(false), 1500);
                    }}
                    aria-label="Copy salary collection account number"
                    className="rounded-lg border border-[#e4e4e4] p-2 text-[#2986C4]"
                  >
                    {copiedAcct ? <Check className="h-4 w-4 text-[#0f9523]" /> : <Copy className="h-4 w-4" />}
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs text-[#475467]">
                {dash?.salary_account?.account_name || `${user?.first_name} ${user?.last_name}`}
              </p>
              <p className="text-xs text-[#667085]">
                {dash?.salary_account?.bank_name ? `${dash.salary_account.bank_name} / PaySplit` : "Verify KYC to activate"}
              </p>
            </div>

            <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#101828]">Wallets</h2>
                <Link href="/destinations" className="text-xs font-semibold text-[#2986C4]">
                  Manage
                </Link>
              </div>
              <div className="space-y-2">
                {(dash?.wallets || []).slice(0, 3).map((w) => (
                  <Link
                    key={w.id}
                    href={`/destinations?wallet=${w.id}`}
                    className="flex items-center justify-between rounded-xl border border-[#f2f4f7] p-2.5 text-xs hover:bg-[#fafafa]"
                  >
                    <span className="font-semibold text-[#101828]">{w.name}</span>
                    <span className="font-bold tabular-nums text-[#101828]">
                      {formatMoney(w.available_balance_minor, w.currency)}
                    </span>
                  </Link>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <div className="flex items-center gap-2 text-sm font-bold text-[#101828]">
                <HelpCircle className="h-4 w-4 text-[#33A7F5]" aria-hidden="true" /> Here to help
              </div>
              <p className="mt-1 text-xs text-[#667085]">
                Questions about your salary account or split rules? Our support team responds at support@paysplit.name.ng.
              </p>
            </div>
          </aside>

          {/* Right Settings Column */}
          <div className="space-y-6 lg:col-span-8">
            <form onSubmit={saveProfile} className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <h2 className="mb-4 text-base font-bold text-[#101828]">Personal details</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="prof-first" className="mb-1 block text-xs font-medium text-[#344054]">
                    First name
                  </label>
                  <input
                    id="prof-first"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="prof-last" className="mb-1 block text-xs font-medium text-[#344054]">
                    Last name
                  </label>
                  <input
                    id="prof-last"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="prof-email" className="mb-1 block text-xs font-medium text-[#344054]">
                    Email address
                  </label>
                  <input
                    id="prof-email"
                    disabled
                    value={user?.email || ""}
                    className="h-11 w-full rounded-xl border border-[#e4e4e4] bg-[#f5f5f5] px-3.5 text-sm text-[#667085]"
                  />
                </div>
                <div>
                  <label htmlFor="prof-phone" className="mb-1 block text-xs font-medium text-[#344054]">
                    Phone Number
                  </label>
                  <input
                    id="prof-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
              </div>
              <div className="mt-4 text-right">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 rounded-xl bg-[#33A7F5] px-5 text-xs font-semibold text-white hover:bg-[#2986C4]"
                >
                  Save Personal Details
                </button>
              </div>
            </form>

            <form onSubmit={saveSalarySource} className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <h2 className="mb-4 text-base font-bold text-[#101828]">Salary Income Source</h2>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="prof-emp" className="mb-1 block text-xs font-medium text-[#344054]">
                    Employer
                  </label>
                  <input
                    id="prof-emp"
                    value={employer}
                    onChange={(e) => setEmployer(e.target.value)}
                    placeholder="e.g. Talent Nation"
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="prof-sal" className="mb-1 block text-xs font-medium text-[#344054]">
                    Monthly Salary Amount ({user?.default_currency || "NGN"})
                  </label>
                  <input
                    id="prof-sal"
                    inputMode="numeric"
                    value={salaryAmount}
                    onChange={(e) => setSalaryAmount(e.target.value)}
                    placeholder="850000"
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="prof-day" className="mb-1 block text-xs font-medium text-[#344054]">
                    Expected Payday Day
                  </label>
                  <select
                    id="prof-day"
                    value={paydayDay}
                    onChange={(e) => setPaydayDay(Number(e.target.value))}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
                  >
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>{d}th of month</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="mt-4 text-right">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 rounded-xl bg-[#33A7F5] px-5 text-xs font-semibold text-white hover:bg-[#2986C4]"
                >
                  Save Salary Source
                </button>
              </div>
            </form>

            <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#101828]">Notifications</h2>
                <div className="inline-flex rounded-xl border border-[#e4e4e4] p-1 text-xs">
                  {(["push", "sms", "email"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setNotifTab(t)}
                      className={`rounded-lg px-3 py-1 capitalize ${
                        notifTab === t ? "bg-[#EBF6FE] font-semibold text-[#2986C4]" : "text-[#667085]"
                      }`}
                    >
                      {t === "sms" ? "SMS Alerts" : t === "push" ? "Push Notifications" : "Email Notifications"}
                    </button>
                  ))}
                </div>
              </div>

              {prefs && (
                <div className="space-y-3 text-sm">
                  <label className="flex items-center justify-between rounded-xl border border-[#f2f4f7] p-3">
                    <span>
                      {notifTab === "push"
                        ? "Enable Push Notifications"
                        : notifTab === "sms"
                          ? "Enable SMS Alerts"
                          : "Enable Email Notifications"}
                    </span>
                    <input
                      type="checkbox"
                      checked={
                        notifTab === "push"
                          ? prefs.push_enabled
                          : notifTab === "sms"
                            ? prefs.sms_enabled
                            : prefs.email_enabled
                      }
                      onChange={(e) =>
                        void togglePref(
                          notifTab === "push"
                            ? "push_enabled"
                            : notifTab === "sms"
                              ? "sms_enabled"
                              : "email_enabled",
                          e.target.checked,
                        )
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-[#f2f4f7] p-3">
                    <span>Incoming Salary Alerts</span>
                    <input
                      type="checkbox"
                      checked={prefs.salary_alerts}
                      onChange={(e) => void togglePref("salary_alerts", e.target.checked)}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-[#f2f4f7] p-3">
                    <span>Split Execution Summaries</span>
                    <input
                      type="checkbox"
                      checked={prefs.split_summaries}
                      onChange={(e) => void togglePref("split_summaries", e.target.checked)}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-[#f2f4f7] p-3">
                    <span>Transfer Failure & Reversal Alerts</span>
                    <input
                      type="checkbox"
                      checked={prefs.failure_alerts}
                      onChange={(e) => void togglePref("failure_alerts", e.target.checked)}
                    />
                  </label>
                </div>
              )}
            </section>

            <form onSubmit={handlePasswordSubmit} className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs">
              <h2 className="mb-4 text-base font-bold text-[#101828]">
                {user?.has_password ? "Security · Change Password" : "Security · Set Account Password"}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {user?.has_password && (
                  <div className="sm:col-span-2">
                    <label htmlFor="sec-cur" className="mb-1 block text-xs font-medium text-[#344054]">
                      Current Password
                    </label>
                    <input
                      id="sec-cur"
                      type="password"
                      required
                      minLength={8}
                      value={currentPw}
                      onChange={(e) => setCurrentPw(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                    />
                  </div>
                )}
                <div>
                  <label htmlFor="sec-new" className="mb-1 block text-xs font-medium text-[#344054]">
                    New Password
                  </label>
                  <input
                    id="sec-new"
                    type="password"
                    required
                    minLength={8}
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="sec-conf" className="mb-1 block text-xs font-medium text-[#344054]">
                    Confirm New Password
                  </label>
                  <input
                    id="sec-conf"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPw}
                    onChange={(e) => setConfirmPw(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
              </div>
              <div className="mt-4 text-right">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-10 rounded-xl bg-[#33A7F5] px-5 text-xs font-semibold text-white hover:bg-[#2986C4]"
                >
                  {user?.has_password ? "Change password" : "Set password"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </CustomerShell>
  );
}
