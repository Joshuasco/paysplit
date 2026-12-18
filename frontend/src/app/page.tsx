"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Eye, EyeOff, X } from "lucide-react";
import { BrandLogo, BrandMarkIcon } from "@/components/ui/Logo";
import { OtpInput } from "@/components/ui/OtpInput";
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
    <div className="relative min-h-screen overflow-clip bg-black text-white lg:min-h-[max(100dvh,min(62.78vw,904px))]">
      {/* Figma landing backdrop: black with a navy glow rising from the bottom-left */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(70% 60% at 0% 100%, #0F324A 0%, rgba(15,50,74,0.35) 45%, rgba(0,0,0,0) 75%), linear-gradient(180deg, #000000 0%, #070707 60%, #0B0B0B 100%)",
        }}
      />

      {/* Top navigation (Figma: logo · About PaySplit / Blog / Contact · Login → · Get Started →) */}
      {/* Fixed on scroll: sticky (root uses overflow-clip, which, unlike overflow-hidden, keeps sticky working) */}
      <div className="sticky top-0 z-30 bg-black/80 backdrop-blur-md">
      <header className="relative mx-auto flex h-[72px] max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:h-[102px] lg:pl-[54px] lg:pr-[52px]">
        <BrandLogo href="/" dark />

        <nav aria-label="Main" className="hidden items-center gap-[30px] text-[15px] text-white/90 md:flex lg:absolute lg:left-1/2 lg:-translate-x-1/2 lg:gap-[46px]">
          <a href="#about" className="hover:text-white">About PaySplit</a>
          <a href="#blog" className="hover:text-white">Blog</a>
          <a href="#contact" className="hover:text-white">Contact</a>
        </nav>

        <div className="flex items-center gap-3 sm:gap-4 lg:gap-[32px]">
          {user ? (
            <Link
              href="/dashboard"
              className="inline-flex h-11 items-center gap-2 rounded-[10px] bg-[#33A7F5] px-5 text-[15px] font-medium text-white hover:bg-[#2986C4] lg:h-[58px] lg:px-8"
            >
              Go to Dashboard <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : (
            <>
              <button
                type="button"
                onClick={() => openModal("signin")}
                className="inline-flex items-center gap-2 text-[15px] text-white/90 hover:text-white"
              >
                Login <ArrowRight className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => openModal("signup")}
                className="inline-flex h-11 items-center gap-2 rounded-[10px] bg-[#33A7F5] px-4 text-[15px] font-medium text-white hover:bg-[#2986C4] sm:px-5 lg:h-[58px] lg:px-[13px]"
              >
                Get Started <ArrowRight className="hidden h-4 w-4 sm:block" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </header>
      </div>

      {/* Laptop artwork (Figma "MacBook #13"): the render on its ledge, darkened as in the frame.
          Desktop: placed in a 1440x904 reference frame with the Figma offsets, so it scales with width.
          The page is at least that frame's height (62.78vw, max 904px) so short windows scroll to the base. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 mx-auto hidden aspect-[1440/904] max-w-[1440px] lg:block">
        <Image
          src="/landing/hero-laptop.webp"
          alt="PaySplit dashboard shown on a laptop: balances, split allocation, wallets and the next split run"
          width={2400}
          height={1391}
          priority
          sizes="103vw"
          className="absolute left-[13.667%] top-[24.4%] h-auto w-[102.65%] max-w-none select-none mix-blend-lighten"
        />
      </div>

      {/* Hero (Figma "Landing Page") */}
      <main
        id="main-content"
        className="relative mx-auto flex min-h-[calc(100dvh-72px)] max-w-[1440px] flex-col lg:min-h-[calc(100dvh-102px)]"
      >
        <div className="relative z-10 px-5 pt-10 sm:px-8 sm:pt-16 lg:pl-[57px] lg:pt-[clamp(120px,11.7vw,168px)]">
          <h1 className="font-hero text-[38px] font-normal leading-[0.97] tracking-[-0.01em] text-white min-[380px]:text-[44px] sm:text-[56px] lg:text-[min(4.93vw,71px)] lg:leading-[0.845]">
            <span className="lg:block">We automate </span>
            <span className="lg:block">salary partitions </span>
            <span className="lg:block">that ignite </span>
            <span className="lg:block">financial clarity.</span>
          </h1>

          <div className="mt-8 flex flex-wrap gap-2 lg:mt-[29px]" aria-label="Mobile apps">
            <StoreBadge store="apple" />
            <StoreBadge store="google" />
          </div>
        </div>

        {/* Mobile and tablet: the same artwork below the copy, cropped to the laptop */}
        <div className="relative -mb-4 mt-6 overflow-hidden lg:hidden">
          <Image
            src="/landing/hero-laptop.webp"
            alt="PaySplit dashboard shown on a laptop: balances, split allocation, wallets and the next split run"
            width={2400}
            height={1391}
            priority
            sizes="150vw"
            className="ml-[-11%] h-auto w-[150%] max-w-none sm:ml-[-8%] sm:w-[135%] select-none mix-blend-lighten"
          />
        </div>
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

      {/* Email OTP Verification Modal (Figma auth "mail verification(otp)": six square code boxes) */}
      <Modal
        open={modal === "otp_verify" || modal === "otp_login_verify"}
        onClose={() => setModal(null)}
        maxWidthClass="max-w-[540px]"
        hideCloseButton
      >
        <div className="text-center">
          <BrandMarkIcon />
          <h1 className="mt-5 text-2xl font-semibold text-[#101828]">Please check your email</h1>
          <p className="mt-1 text-sm text-[#475467]">
            We&apos;ve sent a code to <span className="break-all">{pendingEmail}</span>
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
          className="mt-[42px]"
        >
          <OtpInput
            value={otpCode}
            onChange={setOtpCode}
            label="6-digit verification code"
            autoFocus
            disabled={busy}
          />

          <p className="mt-3.5 text-center text-sm text-[#475467]">
            Didn&apos;t get a code?{" "}
            <button
              type="button"
              onClick={() => void handleResendOtp(modal === "otp_verify" ? "email_verify" : "otp_login")}
              className="underline underline-offset-2 hover:text-[#101828]"
            >
              Click to resend
            </button>
            .
          </p>

          <button
            type="submit"
            disabled={busy || !/^\d{6}$/.test(otpCode)}
            className="mt-4 h-[58px] w-full rounded-[10px] bg-[#33A7F5] text-base font-medium text-white hover:bg-[#2986C4] disabled:opacity-60"
          >
            {busy ? "Verifying..." : "Verify email"}
          </button>
        </form>

        {/* Last in DOM order so the dialog's initial focus lands on the first code box. */}
        <button
          type="button"
          onClick={() => setModal(null)}
          aria-label="Close dialog"
          className="absolute right-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#667085] transition hover:bg-[#f5f5f5] hover:text-[#101828] md:right-5 md:top-5"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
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


/** "Download on the App Store / Google play" badges from the Figma landing page. */
function StoreBadge({ store }: { store: "apple" | "google" }) {
  const label = store === "apple" ? "App Store" : "Google play";
  return (
    <span
      role="img"
      aria-label={`Download on the ${label}`}
      className="inline-flex h-[52px] items-center gap-3 rounded-[12px] bg-[#121212] pl-4 pr-5 lg:min-w-[172px] lg:pl-[22px] lg:pr-[26px] font-display text-white"
    >
      {store === "apple" ? (
        <svg width="22" height="26" viewBox="0 0 384 512" fill="currentColor" aria-hidden="true">
          <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
        </svg>
      ) : (
        <svg width="22" height="24" viewBox="0 0 24 26" fill="none" aria-hidden="true">
          <path d="M2 1.5v23l11.5-11.5L2 1.5z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M2 1.5l15 8.5-3.5 3L2 1.5zM2 24.5l15-8.5-3.5-3L2 24.5z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M17 10l4.5 2.5a.6.6 0 010 1L17 16" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      )}
      <span className="flex flex-col leading-none">
        <span className="text-[11px] text-white/80">Download on the</span>
        <span className="mt-1 text-[17px] font-medium">{label}</span>
      </span>
    </span>
  );
}
