"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { AdminPageHeading } from "@/components/admin/AdminSection";
import { formatIsoDay } from "@/lib/format";

export default function AdminSettingsPage() {
  const { admin, refreshAdmin, logoutAdmin } = useAuth();

  const [firstName, setFirstName] = useState(admin?.first_name || "");
  const [lastName, setLastName] = useState(admin?.last_name || "");
  const [phone, setPhone] = useState(admin?.phone_number || "");

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!admin) return;
    setFirstName(admin.first_name);
    setLastName(admin.last_name);
    setPhone(admin.phone_number || "");
  }, [admin]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/admin/auth/profile", {
        method: "PATCH",
        scope: "admin",
        body: {
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          phone_number: phone.trim() || null,
        },
      });
      await refreshAdmin();
      setMessage("Admin profile updated.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not update admin profile.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/admin/auth/change-password", {
        method: "POST",
        scope: "admin",
        body: {
          current_password: currentPw,
          new_password: newPw,
          confirm_password: confirmPw,
        },
      });
      setCurrentPw("");
      setNewPw("");
      setConfirmPw("");
      await refreshAdmin();
      setMessage("Admin password updated successfully.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not change password.");
    } finally {
      setBusy(false);
    }
  };

  const initials = `${admin?.first_name?.[0] ?? "A"}${admin?.last_name?.[0] ?? ""}`.toUpperCase();
  const pwUpdated = admin?.password_updated_at
    ? new Date(admin.password_updated_at)
        .toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" })
        .replaceAll("/", ".")
    : null;

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:py-8 md:px-8">
        <AdminPageHeading title="Setting" crumbs={[{ label: "Dashboard", href: "/admin" }, { label: "Setting" }]} />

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

        <div className="grid min-w-0 gap-3 rounded-3xl border border-[#EFF0F1] bg-white p-2 sm:p-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,4.4fr)]">
          <aside className="min-w-0 self-start rounded-2xl bg-gradient-to-b from-[#EBF6FF] to-white p-4 sm:p-5">
            <div className="flex min-w-0 items-center gap-4">
              <span
                aria-hidden="true"
                className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#0F324A] text-lg font-semibold text-white sm:h-[72px] sm:w-[72px] sm:text-xl"
              >
                {initials}
              </span>
              <div className="min-w-0">
                <p className="text-xl font-normal text-[#101828] [overflow-wrap:anywhere]">
                  {admin?.first_name} {admin?.last_name}
                </p>
                <p className="mt-1 text-xs text-[#8C8C8C]">{admin?.role_label}</p>
              </div>
            </div>

            <dl className="mt-5 space-y-3 border-t border-[#E4E4E4] pt-4 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="shrink-0 text-[#8C8C8C]">Account ID:</dt>
                <dd className="min-w-0 text-right text-[#101828] [overflow-wrap:anywhere]">{admin?.email}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="shrink-0 text-[#8C8C8C]">Created:</dt>
                <dd className="text-right text-[#101828]">{formatIsoDay(admin?.created_at)}</dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => logoutAdmin("/admin/login")}
              className="mt-5 h-12 w-full rounded-xl border border-[#97D2FA] bg-white text-sm text-[#33A7F5] hover:bg-[#F5FBFF]"
            >
              Sign Out
            </button>
          </aside>

          <div className="min-w-0 space-y-3 rounded-2xl bg-[#F9F9F9] p-2 sm:p-3">
            <form onSubmit={handleSaveProfile} className="space-y-3">
              <h2 className="px-1 pt-1 text-base font-normal text-[#101828]">Personal details</h2>
              <div className="rounded-2xl border border-[#F1F1F1] bg-white p-3 sm:p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="adm-p-first" className={LABEL}>
                      First name
                    </label>
                    <input
                      id="adm-p-first"
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      className={INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-p-last" className={LABEL}>
                      Last name
                    </label>
                    <input
                      id="adm-p-last"
                      required
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      className={INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-p-email" className={LABEL}>
                      Email address
                    </label>
                    <input
                      id="adm-p-email"
                      disabled
                      value={admin?.email || ""}
                      className={`${INPUT} cursor-not-allowed text-[#667085]`}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-p-phone" className={LABEL}>
                      Phone Number
                    </label>
                    <input
                      id="adm-p-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+234 803 000 0000"
                      className={INPUT}
                    />
                  </div>
                </div>
                <button type="submit" disabled={busy} className={`${OUTLINE_BTN} mt-4`}>
                  Save details
                </button>
              </div>
            </form>

            <form onSubmit={handleChangePassword} className="space-y-3">
              <h2 className="px-1 pt-1 text-base font-normal text-[#101828]">Security</h2>
              <div className="rounded-2xl border border-[#F1F1F1] bg-white p-3 sm:p-4">
                <p className="text-sm text-[#101828]">Password</p>
                <p className="mt-0.5 text-xs text-[#8C8C8C]">
                  {pwUpdated ? `Last updated ${pwUpdated}` : "Not changed since the account was created"}
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="adm-sec-cur" className={LABEL}>
                      Current Password
                    </label>
                    <input
                      id="adm-sec-cur"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="current-password"
                      placeholder="Enter current password"
                      value={currentPw}
                      onChange={(e) => setCurrentPw(e.target.value)}
                      className={INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-sec-new" className={LABEL}>
                      New Password
                    </label>
                    <input
                      id="adm-sec-new"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      placeholder="Enter new password"
                      value={newPw}
                      onChange={(e) => setNewPw(e.target.value)}
                      className={INPUT}
                    />
                  </div>
                  <div>
                    <label htmlFor="adm-sec-conf" className={LABEL}>
                      Confirm New Password
                    </label>
                    <input
                      id="adm-sec-conf"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      placeholder="Re-enter new password"
                      value={confirmPw}
                      onChange={(e) => setConfirmPw(e.target.value)}
                      className={INPUT}
                    />
                  </div>
                </div>
                <button type="submit" disabled={busy} className={`${OUTLINE_BTN} mt-4`}>
                  Change password
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </AdminShell>
  );
}

const LABEL = "mb-1.5 block text-xs text-[#101828]";
const INPUT =
  "h-12 w-full rounded-xl border border-[#E4E4E4] bg-white px-3.5 text-sm text-[#101828] placeholder:text-[#8C8C8C] focus:border-[#33A7F5] focus:outline-none disabled:bg-white";
const OUTLINE_BTN =
  "h-9 rounded-xl border border-[#97D2FA] bg-white px-4 text-xs text-[#33A7F5] hover:bg-[#F5FBFF] disabled:opacity-50";
