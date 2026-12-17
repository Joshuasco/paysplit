"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, CheckCircle2, ChevronLeft, ShieldCheck, Upload } from "lucide-react";
import { CustomerShell } from "@/components/layout/CustomerShell";
import { SetupChecklistModal } from "@/components/onboarding/SetupChecklistModal";
import { Modal } from "@/components/ui/Modal";
import { useAuth } from "@/context/auth-context";
import { apiFetch, ApiError } from "@/lib/api";
import type { KycStatusOut } from "@/lib/types";

const COUNTRIES = [
  "Nigeria",
  "United States",
  "United Kingdom",
  "Ghana",
  "Kenya",
  "South Africa",
  "Canada",
];

export default function KycPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();

  const { data: kycState, isLoading } = useQuery({
    queryKey: ["kyc-status"],
    queryFn: () => apiFetch<KycStatusOut>("/kyc/status"),
  });

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [country, setCountry] = useState("Nigeria");
  const [phone, setPhone] = useState("");
  const [regionMode, setRegionMode] = useState<"nigeria" | "international">("nigeria");
  const [ngType, setNgType] = useState<"bvn" | "nin">("bvn");
  const [ngNumber, setNgNumber] = useState("");
  const [rawIdentityForVa, setRawIdentityForVa] = useState("");

  // International fields
  const [intlType, setIntlType] = useState<"passport" | "drivers_license" | "national_id">("passport");
  const [intlNumber, setIntlNumber] = useState("");
  const [dob, setDob] = useState("");
  const [address, setAddress] = useState("");
  const [docBase64, setDocBase64] = useState<string | undefined>(undefined);

  // Liveness
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [selfieBase64, setSelfieBase64] = useState<string>("");

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approvedModalOpen, setApprovedModalOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);

  useEffect(() => {
    if (!kycState) return;
    if (kycState.kyc_status === "approved") {
      setStep(3);
    } else if (kycState.identity_done) {
      setStep(3);
    } else if (kycState.profile_basics_done) {
      setStep(2);
    }
    if (kycState.region === "international") setRegionMode("international");
  }, [kycState]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // The <video> only mounts once cameraActive is true, so attach the stream after that render.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!cameraActive || !video || !stream) return;
    video.srcObject = stream;
    video.play().catch(() => {
      setError("Could not start the camera preview. You can upload a clear selfie image below instead.");
    });
  }, [cameraActive]);

  const handleStep1 = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<KycStatusOut>("/kyc/profile-basics", {
        method: "POST",
        body: { country, phone_number: phone.trim() },
      });
      await queryClient.setQueryData(["kyc-status"], res);
      setRegionMode(country === "Nigeria" ? "nigeria" : "international");
      setStep(2);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Invalid phone number or country.");
    } finally {
      setBusy(false);
    }
  };

  const handleStep2 = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      let res: KycStatusOut;
      if (regionMode === "nigeria") {
        res = await apiFetch<KycStatusOut>("/kyc/nigeria/verify", {
          method: "POST",
          body: { id_type: ngType, id_number: ngNumber.trim() },
        });
        setRawIdentityForVa(ngNumber.trim());
      } else {
        res = await apiFetch<KycStatusOut>("/kyc/international/submit", {
          method: "POST",
          body: {
            id_type: intlType,
            id_number: intlNumber.trim(),
            date_of_birth: dob,
            address: address.trim(),
            document_front_base64: docBase64,
          },
        });
      }
      await queryClient.setQueryData(["kyc-status"], res);
      setStep(3);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Identity submission failed.");
    } finally {
      setBusy(false);
    }
  };

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      streamRef.current = stream;
      setCameraReady(false);
      setCameraActive(true);
    } catch {
      setError("Camera access unavailable. You can upload a clear selfie image below instead.");
    }
  };

  const captureFromCamera = async () => {
    if (!videoRef.current || !cameraReady) return;
    const canvas = document.createElement("canvas");
    canvas.width = videoRef.current.videoWidth || 480;
    canvas.height = videoRef.current.videoHeight || 360;
    const ctx = canvas.getContext("2d");
    ctx?.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    setSelfieBase64(dataUrl);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
    setCameraReady(false);
    await submitLiveness(dataUrl);
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>, target: "doc" | "selfie") => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      if (target === "doc") setDocBase64(result);
      else setSelfieBase64(result);
    };
    reader.readAsDataURL(file);
  };

  const submitLiveness = async (imgOverride?: string) => {
    const payloadImg = imgOverride || selfieBase64;
    if (!payloadImg) {
      setError("Please capture a liveness shot or upload a clear selfie photo.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      // BVN/NIN goes in the body (never the URL) so it cannot leak into access logs.
      const res = await apiFetch<KycStatusOut>("/kyc/liveness", {
        method: "POST",
        body: {
          image_base64: payloadImg,
          ...(rawIdentityForVa ? { identity_number_for_va: rawIdentityForVa } : {}),
        },
      });
      await queryClient.setQueryData(["kyc-status"], res);
      await refreshUser();
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      if (res.kyc_status === "approved") {
        setApprovedModalOpen(true);
      } else {
        setError(res.failure_reason || `Verification status: ${res.kyc_status}`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Liveness check failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <CustomerShell>
      <div className="mx-auto max-w-[1140px] px-4 py-8 md:px-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-[#101828]">Complete KYC</h1>
          <p className="mt-1 text-sm text-[#667085]">
            Dashboard / Onboarding
          </p>
        </div>

        {isLoading ? (
          <div className="h-72 animate-pulse rounded-2xl border border-[#e4e4e4] bg-white" />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Vertical Progress Card (WhatsApp #28–#34) */}
            <aside className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs lg:col-span-4">
              <div className="flex flex-col items-center text-center">
                <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EBF6FE] text-[#33A7F5]">
                  <ShieldCheck className="h-7 w-7" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-semibold text-[#101828]">
                  Profile Verification Progress Bar
                </p>
              </div>

              <ol className="mt-6 space-y-5">
                {[
                  {
                    num: 1,
                    title: "Profile Basics",
                    done: Boolean(kycState?.profile_basics_done || step > 1),
                  },
                  {
                    num: 2,
                    title: "Identity Verification",
                    done: Boolean(kycState?.identity_done || step > 2),
                  },
                  {
                    num: 3,
                    title: "Biometrics Liveness",
                    done: kycState?.kyc_status === "approved",
                  },
                ].map((item) => {
                  const active = step === item.num;
                  return (
                    <li key={item.num} className="flex items-center gap-3">
                      <span
                        className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          item.done
                            ? "bg-[#33A7F5] text-white"
                            : active
                              ? "border-2 border-[#33A7F5] bg-[#EBF6FE] text-[#2986C4]"
                              : "border border-[#d0d5dd] text-[#667085]"
                        }`}
                      >
                        {item.done ? "✓" : item.num}
                      </span>
                      <button
                        type="button"
                        onClick={() => setStep(item.num as 1 | 2 | 3)}
                        className={`text-left text-sm font-medium ${
                          active ? "font-semibold text-[#101828]" : "text-[#667085]"
                        }`}
                      >
                        {item.title}
                      </button>
                    </li>
                  );
                })}
              </ol>

              <p className="mt-8 border-t border-[#e4e4e4] pt-4 text-xs leading-relaxed text-[#667085]">
                We&apos;ll use your verified identity strictly to activate your dedicated salary
                collection account and enable automated payroll splitting.
              </p>
            </aside>

            {/* Right Active Step Panel */}
            <section className="rounded-2xl border border-[#e4e4e4] bg-white p-6 shadow-xs lg:col-span-8">
              <div className="mb-6 flex items-center justify-between border-b border-[#e4e4e4] pb-4">
                <button
                  type="button"
                  onClick={() => (step > 1 ? setStep((step - 1) as 1 | 2 | 3) : router.push("/dashboard"))}
                  className="inline-flex items-center gap-1 text-sm font-medium text-[#475467] hover:text-[#101828]"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Previous
                </button>
                <Link
                  href="/dashboard"
                  className="text-sm font-medium text-[#2986C4] hover:underline"
                >
                  Skip step &gt;
                </Link>
              </div>

              {error && (
                <div role="alert" className="mb-5 rounded-xl border border-[#fecdca] bg-[#fef3f2] px-4 py-3 text-sm text-[#d92d20]">
                  {error}
                </div>
              )}

              {step === 1 && (
                <form onSubmit={handleStep1} className="space-y-5">
                  <div>
                    <h2 className="text-lg font-bold text-[#101828]">Profile Basics</h2>
                    <p className="mt-1 text-sm text-[#667085]">
                      Select your operating region and mobile number for salary processing.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="kyc-country" className="mb-1.5 block text-sm font-medium text-[#344054]">
                      Country
                    </label>
                    <select
                      id="kyc-country"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3.5 text-sm text-[#101828]"
                    >
                      {COUNTRIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="kyc-phone" className="mb-1.5 block text-sm font-medium text-[#344054]">
                      Mobile Phone Number
                    </label>
                    <input
                      id="kyc-phone"
                      type="tel"
                      autoComplete="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={country === "Nigeria" ? "+234 803 456 7890" : "+1 415 555 2671"}
                      className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
                  >
                    {busy ? "Saving..." : "Continue"}
                  </button>
                </form>
              )}

              {step === 2 && (
                <form onSubmit={handleStep2} className="space-y-5">
                  <div>
                    <h2 className="text-lg font-bold text-[#101828]">Select Verification Region</h2>
                    <p className="mt-1 text-sm text-[#667085]">
                      Provide government identification credentials corresponding to your country.
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {[
                      { id: "nigeria" as const, title: "Nigeria Identity", sub: "BVN + NIN" },
                      { id: "international" as const, title: "International ID", sub: "Passport / Driver's License" },
                    ].map((opt) => (
                      <label
                        key={opt.id}
                        className={`flex cursor-pointer items-center justify-between rounded-xl border p-3.5 ${
                          regionMode === opt.id
                            ? "border-[#33A7F5] bg-[#EBF6FE]/50"
                            : "border-[#e4e4e4]"
                        }`}
                      >
                        <div>
                          <span className="block text-sm font-semibold text-[#101828]">{opt.title}</span>
                          <span className="block text-xs text-[#667085]">{opt.sub}</span>
                        </div>
                        <input
                          type="radio"
                          name="kyc-region"
                          checked={regionMode === opt.id}
                          onChange={() => setRegionMode(opt.id)}
                        />
                      </label>
                    ))}
                  </div>

                  {regionMode === "nigeria" ? (
                    <div className="space-y-4">
                      <div>
                        <span className="mb-1.5 block text-sm font-medium text-[#344054]">
                          Select Identity Verification Method *
                        </span>
                        <div className="inline-flex rounded-xl border border-[#e4e4e4] p-1">
                          <button
                            type="button"
                            onClick={() => setNgType("bvn")}
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                              ngType === "bvn" ? "bg-[#33A7F5] text-white" : "text-[#475467]"
                            }`}
                          >
                            Bank Verification Number (BVN)
                          </button>
                          <button
                            type="button"
                            onClick={() => setNgType("nin")}
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                              ngType === "nin" ? "bg-[#33A7F5] text-white" : "text-[#475467]"
                            }`}
                          >
                            National ID (NIN)
                          </button>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="kyc-ng-num" className="mb-1.5 block text-sm font-medium text-[#344054]">
                          {ngType === "bvn" ? "BVN (11 digits)" : "NIN (11 digits)"}
                        </label>
                        <input
                          id="kyc-ng-num"
                          type="text"
                          inputMode="numeric"
                          maxLength={11}
                          pattern="\d{11}"
                          required
                          value={ngNumber}
                          onChange={(e) => setNgNumber(e.target.value.replace(/\D/g, "").slice(0, 11))}
                          placeholder="e.g. 22234618239"
                          className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm tabular-nums"
                        />
                        <p className="mt-1.5 text-xs text-[#667085]">
                          Dial *565*0# on your registered mobile number to check your BVN. Your
                          identifier is encrypted in transit and never logged in plain text.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label htmlFor="kyc-intl-type" className="mb-1.5 block text-sm font-medium text-[#344054]">
                            Document Type *
                          </label>
                          <select
                            id="kyc-intl-type"
                            value={intlType}
                            onChange={(e) => setIntlType(e.target.value as typeof intlType)}
                            className="h-11 w-full rounded-xl border border-[#d0d5dd] bg-white px-3 text-sm"
                          >
                            <option value="passport">Passport</option>
                            <option value="drivers_license">Driver&apos;s License</option>
                            <option value="national_id">National ID</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="kyc-intl-num" className="mb-1.5 block text-sm font-medium text-[#344054]">
                            Document Number *
                          </label>
                          <input
                            id="kyc-intl-num"
                            type="text"
                            required
                            value={intlNumber}
                            onChange={(e) => setIntlNumber(e.target.value)}
                            className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                          />
                        </div>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label htmlFor="kyc-dob" className="mb-1.5 block text-sm font-medium text-[#344054]">
                            Date of Birth *
                          </label>
                          <input
                            id="kyc-dob"
                            type="date"
                            required
                            value={dob}
                            onChange={(e) => setDob(e.target.value)}
                            className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor="kyc-addr" className="mb-1.5 block text-sm font-medium text-[#344054]">
                            Residential Address *
                          </label>
                          <input
                            id="kyc-addr"
                            type="text"
                            required
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm"
                          />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="kyc-doc-upload" className="mb-1.5 block text-sm font-medium text-[#344054]">
                          Document Front Photo (Optional, PNG/JPG)
                        </label>
                        <input
                          id="kyc-doc-upload"
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleFileUpload(e, "doc")}
                          className="block w-full text-xs text-[#475467] file:mr-3 file:rounded-lg file:border-0 file:bg-[#EBF6FE] file:px-3 file:py-2 file:font-semibold file:text-[#2986C4]"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
                  >
                    {busy ? "Verifying..." : regionMode === "nigeria" ? `Verify ${ngType.toUpperCase()}` : "Submit for verification"}
                  </button>
                </form>
              )}

              {step === 3 && (
                <div className="space-y-5">
                  <div>
                    <h2 className="text-lg font-bold text-[#101828]">Biometric Liveness Verification</h2>
                    <p className="mt-1 text-sm text-[#667085]">
                      Ensure you are in good lighting. Look directly into the camera frame.
                    </p>
                  </div>

                  <div className="flex flex-col items-center rounded-2xl border border-[#e4e4e4] bg-[#fafafa] p-6">
                    <div className="relative flex h-56 w-44 items-center justify-center overflow-hidden rounded-[999px] border-4 border-[#34C759] bg-[#0F324A]/10">
                      {cameraActive ? (
                        <video
                          ref={videoRef}
                          muted
                          playsInline
                          autoPlay
                          onLoadedData={() => setCameraReady(true)}
                          aria-label="Live camera preview"
                          className="h-full w-full -scale-x-100 object-cover"
                        />
                      ) : selfieBase64 ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={selfieBase64} alt="Captured selfie preview" className="h-full w-full object-cover" />
                      ) : (
                        <Camera className="h-12 w-12 text-[#667085]" aria-hidden="true" />
                      )}
                    </div>
                    <p className="mt-3 text-xs font-medium text-[#475467]">
                      Position your face inside the oval
                    </p>

                    <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                      {!cameraActive ? (
                        <button
                          type="button"
                          onClick={startCamera}
                          className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#d0d5dd] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
                        >
                          <Camera className="h-4 w-4" aria-hidden="true" /> Open Camera
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy || !cameraReady}
                          onClick={captureFromCamera}
                          className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#33A7F5] px-5 text-sm font-semibold text-white hover:bg-[#2986C4]"
                        >
                          {cameraReady ? "Take shot" : "Starting camera..."}
                        </button>
                      )}

                      <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#d0d5dd] bg-white px-4 text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]">
                        <Upload className="h-4 w-4" aria-hidden="true" /> Upload Selfie
                        <input
                          type="file"
                          accept="image/*"
                          capture="user"
                          onChange={(e) => handleFileUpload(e, "selfie")}
                          className="visually-hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy || !selfieBase64}
                    onClick={() => void submitLiveness()}
                    className="h-11 w-full rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4] disabled:opacity-60"
                  >
                    {busy ? "Verifying biometrics..." : "Submit Liveness Verification"}
                  </button>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* Identity Approved Modal (WhatsApp #26) */}
      <Modal
        open={approvedModalOpen}
        onClose={() => setApprovedModalOpen(false)}
        maxWidthClass="max-w-[440px]"
      >
        <div className="text-center">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#EBF6FE] text-[#33A7F5]">
            <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 className="mt-3 text-xl font-bold text-[#101828]">Identity Approved</h1>
          <p className="mt-1 text-sm text-[#667085]">
            Your identity and biometric liveness check have been authenticated by the provider.
          </p>
          {kycState?.salary_account?.account_number && (
            <div className="mt-4 rounded-xl bg-[#f5f7fa] p-3 text-left text-xs">
              <p className="font-semibold text-[#101828]">Dedicated Salary Account Provisioned</p>
              <p className="mt-1 tabular-nums text-sm font-bold text-[#2986C4]">
                {kycState.salary_account.account_number} · {kycState.salary_account.bank_name}
              </p>
            </div>
          )}
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setApprovedModalOpen(false);
                router.push("/dashboard");
              }}
              className="h-11 rounded-xl border border-[#d0d5dd] text-sm font-semibold text-[#344054]"
            >
              Go to Dashboard
            </button>
            <button
              type="button"
              onClick={() => {
                setApprovedModalOpen(false);
                setSetupOpen(true);
              }}
              className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              Continue to Setup Checklist
            </button>
          </div>
        </div>
      </Modal>

      <SetupChecklistModal open={setupOpen} onClose={() => setSetupOpen(false)} />
    </CustomerShell>
  );
}
