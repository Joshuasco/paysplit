import Link from "next/link";

export function BrandLogo({
  href = "/",
  dark = false,
  size = "md",
}: {
  href?: string;
  dark?: boolean;
  size?: "sm" | "md";
}) {
  const textColor = dark ? "text-white" : "text-[#0F324A]";
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 focus-visible:rounded-md">
      <svg
        width={size === "sm" ? 26 : 30}
        height={size === "sm" ? 26 : 30}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="16"
          cy="16"
          r="13.5"
          stroke={dark ? "#FFFFFF" : "#0F324A"}
          strokeWidth="2.5"
        />
        <path
          d="M11 21L21 11"
          stroke={dark ? "#33A7F5" : "#33A7F5"}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="11.5" cy="11.5" r="2.2" fill="#33A7F5" />
        <circle cx="20.5" cy="20.5" r="2.2" fill={dark ? "#FFFFFF" : "#0F324A"} />
      </svg>
      <span className={`text-[20px] font-bold tracking-[-0.02em] ${textColor}`}>
        Paysplit
      </span>
    </Link>
  );
}

export function BrandMarkIcon({ size = 40 }: { size?: number }) {
  return (
    <div
      className="inline-flex items-center justify-center rounded-full bg-[#0F324A] text-white shadow-sm"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 32 32" fill="none">
        <circle cx="16" cy="16" r="13" stroke="#FFFFFF" strokeWidth="2.5" />
        <path d="M11 21L21 11" stroke="#33A7F5" strokeWidth="3.2" strokeLinecap="round" />
      </svg>
    </div>
  );
}
