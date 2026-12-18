"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AdminShell } from "@/components/layout/AdminShell";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import { formatShortDate } from "@/lib/format";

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
      setMessage("Admin password updated successfully.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not change password.");
    } finally {
      setBusy(false);
    }
  };

  const initials = `${admin?.first_name?.[0] ?? "A"}${admin?.last_name?.[0] ?? ""}`.toUpperCase();

  return (
    <AdminShell>
      <div className="mx-auto max-w-[1140px] space-y-6 px-4 py-8 md:px-8">
        <div>
          <h1 className="text-2xl font-bold text-[#101828]">Setting</h1>
          <p className="mt-1 text-xs text-[#667085]">Dashboard / Setting</p>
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
          <aside className="min-w-0 rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xs sm:p-6 lg:col-span-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#0F324A] text-base font-bold text-white">
                {initials}
              </span>
              <div>
                <p className="text-base font-bold text-[#101828]">
                  {admin?.first_name} {admin?.last_name}
                </p>
                <p className="text-xs font-medium text-[#2986C4]">{admin?.role_label}</p>
              </div>
            </div>

            <dl className="mt-5 space-y-2 border-t border-[#f2f4f7] pt-4 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="shrink-0 text-[#667085]">Email:</dt>
                <dd className="min-w-0 text-right font-medium text-[#101828] [overflow-wrap:anywhere]">{admin?.email}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#667085]">Created:</dt>
                <dd className="font-medium text-[#101828]">{formatShortDate(admin?.created_at)}</dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => logoutAdmin("/admin/login")}
              className="mt-6 h-10 w-full rounded-xl border border-[#d0d5dd] text-xs font-semibold text-[#344054] hover:bg-[#f5f5f5]"
            >
              Sign Out
            </button>
          </aside>

          <div className="min-w-0 space-y-6 lg:col-span-8">
            <form onSubmit={handleSaveProfile} className="rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xs sm:p-6">
              <h2 className="mb-4 text-base font-bold text-[#101828]">Personal details</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="adm-p-first" className="mb-1 block text-xs font-medium text-[#344054]">
                    First name
                  </label>
                  <input
                    id="adm-p-first"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="adm-p-last" className="mb-1 block text-xs font-medium text-[#344054]">
                    Last name
                  </label>
                  <input
                    id="adm-p-last"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="adm-p-email" className="mb-1 block text-xs font-medium text-[#344054]">
                    Email address
                  </label>
                  <input
                    id="adm-p-email"
                    disabled
                    value={admin?.email || ""}
                    className="h-11 w-full rounded-xl border border-[#e4e4e4] bg-[#f5f5f5] px-3.5 text-sm text-[#667085]"
                  />
                </div>
                <div>
                  <label htmlFor="adm-p-phone" className="mb-1 block text-xs font-medium text-[#344054]">
                    Phone Number
                  </label>
                  <input
                    id="adm-p-phone"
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
                  Save Details
                </button>
              </div>
            </form>

            <form onSubmit={handleChangePassword} className="rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xs sm:p-6">
              <h2 className="mb-4 text-base font-bold text-[#101828]">Security · Password</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="adm-sec-cur" className="mb-1 block text-xs font-medium text-[#344054]">
                    Current Password
                  </label>
                  <input
                    id="adm-sec-cur"
                    type="password"
                    required
                    minLength={8}
                    value={currentPw}
                    onChange={(e) => setCurrentPw(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="adm-sec-new" className="mb-1 block text-xs font-medium text-[#344054]">
                    New Password
                  </label>
                  <input
                    id="adm-sec-new"
                    type="password"
                    required
                    minLength={8}
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="adm-sec-conf" className="mb-1 block text-xs font-medium text-[#344054]">
                    Confirm New Password
                  </label>
                  <input
                    id="adm-sec-conf"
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
