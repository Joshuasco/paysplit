import Image from "next/image";
import Link from "next/link";

/** Official PaySplit mark (`paysplit ui_ux/paysplit logo.png`). */
const LOGO_SRC = "/brand/paysplit-logo.png";

/** Brand lock-up (mark + "Paysplit" wordmark) used in every header. */
export function BrandLogo({
  href = "/",
  dark = false,
  size = "md",
}: {
  href?: string;
  /** White wordmark for dark backgrounds (landing page). */
  dark?: boolean;
  size?: "sm" | "md";
}) {
  const mark = size === "sm" ? 22 : 26;
  return (
    <Link
      href={href}
      aria-label="Paysplit home"
      className="inline-flex items-center gap-2 focus-visible:rounded-md"
    >
      <Image src={LOGO_SRC} alt="" width={mark} height={mark} priority />
      <span
        className={`${size === "sm" ? "text-[15px]" : "text-[16px]"} font-medium tracking-[-0.01em] ${
          dark ? "text-white" : "text-[#101828]"
        }`}
      >
        Paysplit
      </span>
    </Link>
  );
}

/** Stand-alone mark shown at the top of auth modals (rendered black, as in the Figma modals). */
export function BrandMarkIcon({ size = 40 }: { size?: number }) {
  return (
    <Image
      src={LOGO_SRC}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="mx-auto brightness-0"
    />
  );
}
