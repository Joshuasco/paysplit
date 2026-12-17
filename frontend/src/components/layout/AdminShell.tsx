"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { LogOut } from "lucide-react";
import { BrandLogo } from "@/components/ui/Logo";
import { useAuth } from "@/context/auth-context";

const ADMIN_NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/users", label: "Manage Users" },
  { href: "/admin/settings", label: "Settings" },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { admin, loadingAdmin, logoutAdmin } = useAuth();

  useEffect(() => {
    if (!loadingAdmin && !admin) {
      router.replace("/admin/login");
    }
  }, [loadingAdmin, admin, router]);

  if (loadingAdmin || !admin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#fbfdff]">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#33A7F5] border-t-transparent" />
      </div>
    );
  }

  const initials = `${admin.first_name[0] ?? "A"}${admin.last_name[0] ?? ""}`.toUpperCase();

  return (
    <div className="min-h-screen bg-[#fbfdff] pb-12">
      <header className="sticky top-0 z-30 h-[64px] border-b border-[#e4e4e4] bg-white">
        <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between px-4 md:px-8">
          <BrandLogo href="/admin" />

          <nav aria-label="Admin Navigation" className="flex items-center gap-1">
            {ADMIN_NAV.map((item) => {
              const active =
                item.href === "/admin"
                  ? pathname === "/admin"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative px-4 py-5 text-sm font-medium ${
                    active ? "text-[#101828]" : "text-[#667085] hover:text-[#101828]"
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 bottom-0 h-[3px] rounded-t-full bg-[#33A7F5]"
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/admin/settings"
              className="inline-flex items-center gap-2 rounded-full border border-[#e4e4e4] bg-white py-1 pl-1 pr-3 text-sm font-medium text-[#101828] hover:bg-[#f5f5f5]"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#0F324A] text-xs font-semibold text-white">
                {initials}
              </span>
              <span className="hidden sm:inline">{admin.first_name}</span>
            </Link>
            <button
              type="button"
              onClick={() => logoutAdmin("/admin/login")}
              aria-label="Sign out of Admin Portal"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[#e4e4e4] px-3 text-xs font-semibold text-[#475467] hover:bg-[#f5f5f5]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main id="main-content">{children}</main>
    </div>
  );
}
