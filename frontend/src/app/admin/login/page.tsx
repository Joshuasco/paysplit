"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { BrandLogo, BrandMarkIcon } from "@/components/ui/Logo";
import { Modal } from "@/components/ui/Modal";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import type { AuthTokenResponse } from "@/lib/types";

export default function AdminLoginPage() {
  const router = useRouter();
  const { setAdminSession } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetStep, setResetStep] = useState<1 | 2>(1);
  const [otpCode, setOtpCode] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const bundle = await apiFetch<AuthTokenResponse>("/admin/auth/login", {
        method: "POST",
        skipAuth: true,
        scope: "admin",
        body: {
          email: email.trim().toLowerCase(),
          password,
          remember_me: rememberMe,
        },
      });
      setAdminSession(bundle);
      router.push("/admin");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Invalid admin credentials.");
    } finally {
      setBusy(false);
    }
  };

  const handleSendReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/admin/auth/forgot-password", {
        method: "POST",
        skipAuth: true,
        scope: "admin",
        body: { email: email.trim().toLowerCase() },
      });
      setResetStep(2);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/admin/auth/reset-password", {
        method: "POST",
        skipAuth: true,
        scope: "admin",
        body: {
          email: email.trim().toLowerCase(),
          code: otpCode.trim(),
          new_password: newPw,
          confirm_password: confirmPw,
        },
      });
      setForgotOpen(false);
      setResetStep(1);
      setInfo("Admin password updated. Please sign in.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Reset failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[#fbfdff]">
      <header className="flex h-[68px] items-center justify-between border-b border-[#e4e4e4] bg-white px-6 md:px-10">
        <BrandLogo href="/" />
        <span className="rounded-full bg-[#EBF6FE] px-3 py-1 text-xs font-semibold text-[#2986C4]">
          Administrator Portal
        </span>
      </header>

      <main id="main-content" className="mx-auto flex w-full max-w-[440px] flex-1 items-center px-4 py-12">
        <div className="w-full rounded-[20px] border border-[#e4e4e4] bg-white p-7 shadow-sm">
          <div className="text-center">
            <BrandMarkIcon />
            <h1 className="mt-3 text-xl font-bold text-[#101828]">Welcome back!</h1>
            <p className="mt-1 text-sm text-[#667085]">
              Please enter your administrator credentials to sign in
            </p>
          </div>

          {error && (
            <div role="alert" className="mt-4 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
              {error}
            </div>
          )}
          {info && (
            <div role="status" className="mt-4 rounded-xl border border-[#bbf0cc] bg-[#eafaf0] px-3 py-2 text-sm text-[#0f9523]">
              {info}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label htmlFor="adm-email" className="mb-1 block text-sm font-medium text-[#344054]">
                Email
              </label>
              <input
                id="adm-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>

            <div>
              <label htmlFor="adm-pw" className="mb-1 block text-sm font-medium text-[#344054]">
                Password
              </label>
              <div className="relative">
                <input
                  id="adm-pw"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 pr-10 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-2.5 rounded p-1 text-[#667085]"
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-2 text-[#475467]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                Remember for 30 days
              </label>
              <button
                type="button"
                onClick={() => setForgotOpen(true)}
                className="font-semibold text-[#2986C4] hover:underline"
              >
                Forgot password
              </button>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
            >
              {busy ? "Signing in..." : "Confirm"}
            </button>
          </form>
        </div>
      </main>

      <footer className="px-6 py-4 text-center text-xs text-[#667085]">
        Paysplit Admin Console · Role-isolated authentication
      </footer>

      <Modal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        title="Reset Admin Password"
        maxWidthClass="max-w-[420px]"
      >
        {resetStep === 1 ? (
          <form onSubmit={handleSendReset} className="space-y-4">
            <div>
              <label htmlFor="adm-fp-email" className="mb-1 block text-sm font-medium text-[#344054]">
                Admin Email
              </label>
              <input
                id="adm-fp-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white"
            >
              Send 6-Digit Reset Code
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirmReset} className="space-y-3">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              aria-label="Reset code"
              placeholder="6-digit OTP code"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              aria-label="New password"
              placeholder="New password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              aria-label="Confirm new password"
              placeholder="Confirm new password"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white"
            >
              Confirm Password Reset
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}
