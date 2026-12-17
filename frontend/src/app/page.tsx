"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Eye, EyeOff, ShieldCheck, SlidersHorizontal, Wallet } from "lucide-react";
import { BrandLogo, BrandMarkIcon } from "@/components/ui/Logo";
import { Modal } from "@/components/ui/Modal";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import type { AuthTokenResponse } from "@/lib/types";

type AuthModalView =
  | null
  | "signin"
  | "signup"
  | "otp_verify"
  | "otp_login_verify"
  | "forgot_pw"
  | "reset_pw"
  | "welcome";

export default function LandingPage() {
  const router = useRouter();
  const { user, setCustomerSession } = useAuth();

  const [modal, setModal] = useState<AuthModalView>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Sign In state
  const [loginMode, setLoginMode] = useState<"password" | "otp">("password");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Sign Up state (First Name, Last Name, Email, Password, Confirm Password + Email OTP verification)
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupConfirmPassword, setSignupConfirmPassword] = useState("");
  const [showSignupPw, setShowSignupPw] = useState(false);

  // OTP Verification / Reset state
  const [pendingEmail, setPendingEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [resetNewPw, setResetNewPw] = useState("");
  const [resetConfirmPw, setResetConfirmPw] = useState("");
  const [welcomeName, setWelcomeName] = useState("there");

  const openModal = (next: AuthModalView) => {
    setError(null);
    setInfo(null);
    setModal(next);
  };

  const handleSignUp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (signupPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (signupPassword !== signupConfirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const emailClean = signupEmail.trim().toLowerCase();
      await apiFetch("/auth/signup", {
        method: "POST",
        skipAuth: true,
        body: {
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          email: emailClean,
          password: signupPassword,
        },
      });
      setPendingEmail(emailClean);
      setOtpCode("");
      setWelcomeName(firstName.trim() || "there");
      openModal("otp_verify");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not create account.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySignupOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const bundle = await apiFetch<AuthTokenResponse>("/auth/verify-email", {
        method: "POST",
        skipAuth: true,
        body: { email: pendingEmail, code: otpCode.trim() },
      });
      setCustomerSession(bundle);
      setWelcomeName(bundle.user?.first_name || welcomeName);
      openModal("welcome");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Invalid verification code.");
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async (purpose: "email_verify" | "otp_login") => {
    setError(null);
    setInfo(null);
    try {
      if (purpose === "email_verify") {
        await apiFetch("/auth/resend-otp", {
          method: "POST",
          skipAuth: true,
          body: { email: pendingEmail },
        });
      } else {
        await apiFetch("/auth/otp-login/request", {
          method: "POST",
          skipAuth: true,
          body: { email: pendingEmail },
        });
      }
      setInfo("A fresh 6-digit verification code has been sent to your email.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not resend OTP.");
    }
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const emailClean = loginEmail.trim().toLowerCase();
    try {
      if (loginMode === "otp") {
        await apiFetch("/auth/otp-login/request", {
          method: "POST",
          skipAuth: true,
          body: { email: emailClean },
        });
        setPendingEmail(emailClean);
        setOtpCode("");
        openModal("otp_login_verify");
        return;
      }

      const bundle = await apiFetch<AuthTokenResponse>("/auth/login", {
        method: "POST",
        skipAuth: true,
        body: { email: emailClean, password: loginPassword, remember_me: rememberMe },
      });
      setCustomerSession(bundle);
      setModal(null);
      if (bundle.user?.kyc_status === "approved") {
        router.push("/dashboard");
      } else {
        router.push("/kyc");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.detail.toLowerCase().includes("verify your email")) {
        setPendingEmail(emailClean);
        setOtpCode("");
        await apiFetch("/auth/resend-otp", {
          method: "POST",
          skipAuth: true,
          body: { email: emailClean },
        }).catch(() => {});
        openModal("otp_verify");
        setInfo("Please enter the 6-digit verification code sent to your email to activate your account.");
        return;
      }
      setError(err instanceof ApiError ? err.detail : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtpLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const bundle = await apiFetch<AuthTokenResponse>("/auth/otp-login/verify", {
        method: "POST",
        skipAuth: true,
        body: { email: pendingEmail, code: otpCode.trim(), remember_me: rememberMe },
      });
      setCustomerSession(bundle);
      setModal(null);
      router.push(bundle.user?.kyc_status === "approved" ? "/dashboard" : "/kyc");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Invalid OTP code.");
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const emailClean = loginEmail.trim().toLowerCase();
      await apiFetch("/auth/forgot-password", {
        method: "POST",
        skipAuth: true,
        body: { email: emailClean },
      });
      setPendingEmail(emailClean);
      setOtpCode("");
      openModal("reset_pw");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not send reset code.");
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch("/auth/reset-password", {
        method: "POST",
        skipAuth: true,
        body: {
          email: pendingEmail,
          code: otpCode.trim(),
          new_password: resetNewPw,
          confirm_password: resetConfirmPw,
        },
      });
      openModal("signin");
      setLoginEmail(pendingEmail);
      setInfo("Password updated. Please sign in with your new password.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not reset password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06141E] text-white">
      {/* Top Navigation */}
      <header className="mx-auto flex h-[76px] max-w-[1280px] items-center justify-between px-4 md:px-8">
        <BrandLogo href="/" dark />

        <nav aria-label="Landing Navigation" className="hidden items-center gap-8 text-sm text-[#D0D5DD] md:flex">
          <a href="#features" className="hover:text-white">About PaySplit</a>
          <a href="#how-it-works" className="hover:text-white">How It Works</a>
          <Link href="/admin/login" className="hover:text-white">Admin Portal</Link>
        </nav>

        <div className="flex items-center gap-3">
          {user ? (
            <Link
              href="/dashboard"
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#33A7F5] px-5 text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              Go to Dashboard <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : (
            <>
              <button
                type="button"
                onClick={() => openModal("signin")}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/20 px-4 text-sm font-medium text-white hover:bg-white/10"
              >
                Login <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => openModal("signup")}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#33A7F5] px-5 text-sm font-semibold text-white hover:bg-[#2986C4]"
              >
                Get Started <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Hero Section (Figma Landing Page) */}
      <main id="main-content" className="mx-auto max-w-[1280px] px-4 pb-20 pt-10 md:px-8 md:pt-16">
        <div className="grid items-center gap-12 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-5">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#33A7F5]/30 bg-[#0F324A] px-3.5 py-1 text-xs font-medium text-[#70C4F8]">
              Automated Payroll Partitioning
            </span>
            <h1 className="text-4xl font-bold leading-[1.12] tracking-[-0.03em] text-white sm:text-5xl">
              Manage Your Finances Easier Than Ever
            </h1>
            <p className="text-base leading-relaxed text-[#D0D5DD] sm:text-lg">
              We automate salary partitions that ignite financial clarity. Route
              every paycheck automatically across your goal Wallets and verified
              Beneficiaries in priority order.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => (user ? router.push("/dashboard") : openModal("signup"))}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-[#33A7F5] px-6 text-sm font-semibold text-white shadow-lg shadow-[#33A7F5]/25 hover:bg-[#2986C4]"
              >
                {user ? "Open Dashboard" : "Get Started"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              {!user && (
                <button
                  type="button"
                  onClick={() => openModal("signin")}
                  className="inline-flex h-12 items-center gap-2 rounded-full border border-white/20 px-6 text-sm font-semibold text-white hover:bg-white/10"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>

          {/* Right Product Showcase Card (Figma Dark Laptop Frame Motif) */}
          <div className="lg:col-span-7">
            <div className="rounded-[24px] border border-white/10 bg-gradient-to-br from-[#0F324A] via-[#0B2334] to-[#06141E] p-6 shadow-2xl">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div>
                  <p className="text-xs text-[#98A2B3]">Good Afternoon, Paul!</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-white">₦850,000</p>
                </div>
                <span className="rounded-full bg-[#33A7F5]/20 px-3 py-1 text-xs font-semibold text-[#70C4F8]">
                  Active Auto-Split · 72%
                </span>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                {[
                  { label: "Dec Trip Fund", cat: "Vacation", amt: "₦220,000", pct: "36%", color: "#34C759" },
                  { label: "Emergency Buffer", cat: "Emergency", amt: "₦220,000", pct: "76%", color: "#FF9538" },
                  { label: "Landlord Rent", cat: "Beneficiary", amt: "₦172,500", pct: "Auto", color: "#33A7F5" },
                ].map((c) => (
                  <div key={c.label} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#98A2B3]">{c.cat}</span>
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                    </div>
                    <p className="mt-2 text-sm font-semibold text-white">{c.label}</p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-white">{c.amt}</p>
                    <p className="mt-1 text-[11px] text-[#70C4F8]">{c.pct}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Feature Cards */}
        <section id="features" className="mt-20 grid gap-6 md:grid-cols-3">
          {[
            {
              Icon: ShieldCheck,
              title: "Dedicated Salary Collection Account",
              body: "Complete regional KYC (Nigeria BVN/NIN or International ID) to unlock your automated salary virtual account.",
            },
            {
              Icon: SlidersHorizontal,
              title: "Priority-Ordered Split Engine",
              body: "Define fixed or percentage allocations ordered from priority 1 to 10 with deterministic ledger safeguards.",
            },
            {
              Icon: Wallet,
              title: "Goal Wallets & Verified Payouts",
              body: "Track savings goals with target progress, move funds back when needed, or automate bank beneficiary transfers.",
            },
          ].map(({ Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-[#0B2334]/70 p-6">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#33A7F5]/15 text-[#33A7F5]">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-white">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#98A2B3]">{body}</p>
            </div>
          ))}
        </section>
      </main>

      {/* Sign In Modal ("Welcome back!" - WhatsApp #35) */}
      <Modal
        open={modal === "signin"}
        onClose={() => setModal(null)}
        maxWidthClass="max-w-[440px]"
      >
        <div className="text-center">
          <BrandMarkIcon />
          <h1 className="mt-3 text-xl font-bold text-[#101828]">Welcome back!</h1>
          <p className="mt-1 text-sm text-[#667085]">
            Please enter your details, to sign in to your account
          </p>
        </div>

        <div className="mt-5 grid grid-cols-2 rounded-xl border border-[#e4e4e4] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setLoginMode("password");
              setError(null);
            }}
            className={`rounded-lg py-2 ${loginMode === "password" ? "bg-[#33A7F5] text-white" : "text-[#475467]"}`}
          >
            Password Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setLoginMode("otp");
              setError(null);
            }}
            className={`rounded-lg py-2 ${loginMode === "otp" ? "bg-[#33A7F5] text-white" : "text-[#475467]"}`}
          >
            Email OTP Sign In
          </button>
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

        <form onSubmit={handleSignIn} className="mt-5 space-y-4">
          <div>
            <label htmlFor="signin-email" className="mb-1 block text-sm font-medium text-[#344054]">
              Email
            </label>
            <input
              id="signin-email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="Enter your email"
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
              autoFocus
            />
          </div>

          {loginMode === "password" && (
            <div>
              <label htmlFor="signin-password" className="mb-1 block text-sm font-medium text-[#344054]">
                Password
              </label>
              <div className="relative">
                <input
                  id="signin-password"
                  name="password"
                  type={showLoginPw ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 pr-10 text-sm text-[#101828]"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPw((v) => !v)}
                  aria-label={showLoginPw ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-2.5 rounded p-1 text-[#667085]"
                >
                  {showLoginPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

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
              onClick={() => openModal("forgot_pw")}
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
            {busy ? "Please wait..." : loginMode === "otp" ? "Send 6-Digit Code" : "Confirm"}
          </button>

          <p className="text-center text-xs text-[#667085]">
            Don&apos;t have an account?{" "}
            <button
              type="button"
              onClick={() => openModal("signup")}
              className="font-semibold text-[#2986C4] hover:underline"
            >
              Create One
            </button>
          </p>
        </form>
      </Modal>

      {/* Sign Up Modal ("Create an account" - Password + Email OTP verification) */}
      <Modal
        open={modal === "signup"}
        onClose={() => setModal(null)}
        maxWidthClass="max-w-[460px]"
      >
        <div className="text-center">
          <BrandMarkIcon />
          <h1 className="mt-3 text-xl font-bold text-[#101828]">Create an account</h1>
          <p className="mt-1 text-sm text-[#667085]">
            Enter your details and set a password to create an account
          </p>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {error}
          </div>
        )}

        <form onSubmit={handleSignUp} className="mt-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="signup-first" className="mb-1 block text-sm font-medium text-[#344054]">
                First Name
              </label>
              <input
                id="signup-first"
                name="first_name"
                type="text"
                autoComplete="given-name"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Enter first name"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
                autoFocus
              />
            </div>
            <div>
              <label htmlFor="signup-last" className="mb-1 block text-sm font-medium text-[#344054]">
                Last Name
              </label>
              <input
                id="signup-last"
                name="last_name"
                type="text"
                autoComplete="family-name"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Enter last name"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="signup-email" className="mb-1 block text-sm font-medium text-[#344054]">
              Email
            </label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={signupEmail}
              onChange={(e) => setSignupEmail(e.target.value)}
              placeholder="Enter your email"
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
            />
          </div>

          <div>
            <label htmlFor="signup-password" className="mb-1 block text-sm font-medium text-[#344054]">
              Password
            </label>
            <div className="relative">
              <input
                id="signup-password"
                name="password"
                type={showSignupPw ? "text" : "password"}
                autoComplete="new-password"
                minLength={8}
                required
                value={signupPassword}
                onChange={(e) => setSignupPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 pr-10 text-sm text-[#101828]"
              />
              <button
                type="button"
                onClick={() => setShowSignupPw((v) => !v)}
                aria-label={showSignupPw ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-2.5 rounded p-1 text-[#667085]"
              >
                {showSignupPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="signup-confirm-password" className="mb-1 block text-sm font-medium text-[#344054]">
              Confirm Password
            </label>
            <input
              id="signup-confirm-password"
              name="confirm_password"
              type={showSignupPw ? "text" : "password"}
              autoComplete="new-password"
              minLength={8}
              required
              value={signupConfirmPassword}
              onChange={(e) => setSignupConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
          >
            {busy ? "Creating account..." : "Confirm"}
          </button>

          <p className="text-center text-xs text-[#667085]">
            Already have an account?{" "}
            <button
              type="button"
              onClick={() => openModal("signin")}
              className="font-semibold text-[#2986C4] hover:underline"
            >
              Sign in
            </button>
          </p>
        </form>
      </Modal>

      {/* Email OTP Verification Modal ("Please check your email" - WhatsApp #33) */}
      <Modal
        open={modal === "otp_verify" || modal === "otp_login_verify"}
        onClose={() => setModal(null)}
        maxWidthClass="max-w-[430px]"
      >
        <div className="text-center">
          <BrandMarkIcon />
          <h1 className="mt-3 text-xl font-bold text-[#101828]">Please check your email</h1>
          <p className="mt-1 text-sm text-[#667085]">
            We&apos;ve sent a 6-digit code to <span className="font-semibold text-[#101828]">{pendingEmail}</span>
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

        <form
          onSubmit={modal === "otp_verify" ? handleVerifySignupOtp : handleVerifyOtpLogin}
          className="mt-5 space-y-4"
        >
          <div>
            <label htmlFor="otp-code-input" className="mb-1.5 block text-center text-xs font-medium text-[#475467]">
              6-Digit Verification Code
            </label>
            <input
              id="otp-code-input"
              name="otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="\d{6}"
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="184269"
              className="h-14 w-full rounded-xl border border-[#d0d5dd] text-center text-2xl font-bold tracking-[0.55em] text-[#101828] tabular-nums"
              autoFocus
            />
          </div>

          <p className="text-center text-xs text-[#667085]">
            Didn&apos;t get a code?{" "}
            <button
              type="button"
              onClick={() => void handleResendOtp(modal === "otp_verify" ? "email_verify" : "otp_login")}
              className="font-semibold text-[#2986C4] hover:underline"
            >
              Click to resend
            </button>
          </p>

          <button
            type="submit"
            disabled={busy || otpCode.length !== 6}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
          >
            {busy ? "Verifying..." : "Verify email"}
          </button>
        </form>
      </Modal>

      {/* Welcome Modal ("Welcome to PaySplit, {FirstName}" - WhatsApp #32) */}
      <Modal
        open={modal === "welcome"}
        onClose={() => setModal(null)}
        maxWidthClass="max-w-[500px]"
      >
        <div className="text-center">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#EBF6FE] text-[#33A7F5]">
            <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-3 text-xl font-bold text-[#101828]">
            Welcome to PaySplit, {welcomeName}
          </h1>
          <p className="mt-1 text-sm text-[#667085]">
            Your account was successfully verified! Let&apos;s personalize your profile and set up your salary partitions in under 2 minutes.
          </p>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[#b6e0fc] bg-[#EBF6FE]/40 p-3.5">
            <span className="text-[11px] font-semibold uppercase text-[#2986C4]">Step 1</span>
            <p className="mt-1 text-sm font-semibold text-[#101828]">Profile & Identity Verification</p>
            <p className="mt-0.5 text-xs text-[#667085]">Regional ID + Biometric liveness</p>
          </div>
          <div className="rounded-xl border border-[#e4e4e4] bg-[#fafafa] p-3.5">
            <span className="text-[11px] font-semibold uppercase text-[#667085]">Step 2</span>
            <p className="mt-1 text-sm font-semibold text-[#101828]">Setup Checklist</p>
            <p className="mt-0.5 text-xs text-[#667085]">Income, Wallets, Recipients & Rules</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setModal(null);
              router.push("/dashboard");
            }}
            className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
          >
            Go to Dashboard
          </button>
          <button
            type="button"
            onClick={() => {
              setModal(null);
              router.push("/kyc");
            }}
            className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            Continue to KYC
          </button>
        </div>
      </Modal>

      {/* Forgot Password & Reset Password Modals */}
      <Modal
        open={modal === "forgot_pw"}
        onClose={() => setModal(null)}
        title="Forgot Password"
        subtitle="Enter your email address to receive a 6-digit password reset code."
        maxWidthClass="max-w-[420px]"
      >
        <form onSubmit={handleForgotPassword} className="space-y-4">
          <div>
            <label htmlFor="fp-email" className="mb-1 block text-sm font-medium text-[#344054]">
              Email
            </label>
            <input
              id="fp-email"
              type="email"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            {busy ? "Sending..." : "Send Reset Code"}
          </button>
        </form>
      </Modal>

      <Modal
        open={modal === "reset_pw"}
        onClose={() => setModal(null)}
        title="Reset Password"
        subtitle={`Enter the 6-digit code sent to ${pendingEmail} and choose your new password.`}
        maxWidthClass="max-w-[440px]"
      >
        {error && (
          <div role="alert" className="mb-3 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-3 py-2 text-sm text-[#d92d20]">
            {error}
          </div>
        )}
        <form onSubmit={handleResetPassword} className="space-y-3.5">
          <div>
            <label htmlFor="rp-code" className="mb-1 block text-sm font-medium text-[#344054]">
              6-Digit Code
            </label>
            <input
              id="rp-code"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="rp-pw" className="mb-1 block text-sm font-medium text-[#344054]">
              New Password
            </label>
            <input
              id="rp-pw"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={resetNewPw}
              onChange={(e) => setResetNewPw(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="rp-cpw" className="mb-1 block text-sm font-medium text-[#344054]">
              Confirm New Password
            </label>
            <input
              id="rp-cpw"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={resetConfirmPw}
              onChange={(e) => setResetConfirmPw(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            {busy ? "Resetting..." : "Update Password"}
          </button>
        </form>
      </Modal>
    </div>
  );
}
