"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { LayoutDashboard, LogOut, Settings, Users, type LucideIcon } from "lucide-react";
import { BrandLogo } from "@/components/ui/Logo";
import { useAuth } from "@/context/auth-context";

const ADMIN_NAV: ReadonlyArray<{ href: string; label: string; short: string; Icon: LucideIcon }> = [
  { href: "/admin", label: "Overview", short: "Overview", Icon: LayoutDashboard },
  { href: "/admin/users", label: "Manage Users", short: "Users", Icon: Users },
  { href: "/admin/settings", label: "Settings", short: "Settings", Icon: Settings },
];

const isActive = (pathname: string, href: string) =>
  href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);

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
      <header className="sticky top-0 z-30 border-b border-[#e4e4e4] bg-white">
        <div className="mx-auto flex h-[64px] max-w-[1280px] items-center justify-between gap-3 px-4 md:px-8">
          <BrandLogo href="/admin" />

          <nav aria-label="Admin Navigation" className="hidden items-center gap-1 md:flex">
            {ADMIN_NAV.map((item) => {
              const active = isActive(pathname, item.href);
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

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <Link
              href="/admin/settings"
              aria-label={`Account settings for ${admin.first_name}`}
              className="inline-flex items-center gap-2 rounded-full border border-[#e4e4e4] bg-white p-1 text-sm font-medium text-[#101828] hover:bg-[#f5f5f5] sm:pr-3"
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
              className="inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full border border-[#e4e4e4] px-2.5 text-xs font-semibold text-[#475467] hover:bg-[#f5f5f5] sm:px-3"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        {/* Phones and small tablets: the page links get their own full-width tab row. */}
        <nav aria-label="Admin Navigation" className="border-t border-[#f2f4f7] md:hidden">
          <ul className="mx-auto grid max-w-[1280px] grid-cols-3">
            {ADMIN_NAV.map(({ href, short, Icon }) => {
              const active = isActive(pathname, href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex h-11 items-center justify-center gap-1.5 text-xs font-medium ${
                      active ? "text-[#101828]" : "text-[#667085] hover:text-[#101828]"
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {short}
                    {active && (
                      <span aria-hidden="true" className="absolute inset-x-4 bottom-0 h-[3px] rounded-t-full bg-[#33A7F5]" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>

      <main id="main-content">{children}</main>
    </div>
  );
}
