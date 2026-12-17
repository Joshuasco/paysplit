"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Copy,
  Check,
  History,
  Home,
  LayoutGrid,
  Search,
  SlidersHorizontal,
  User as UserIcon,
  Wallet,
} from "lucide-react";
import { BrandLogo } from "@/components/ui/Logo";
import { Modal } from "@/components/ui/Modal";
import { useAuth } from "@/context/auth-context";
import { apiFetch } from "@/lib/api";
import { formatShortDate } from "@/lib/format";
import type { DashboardOut, NotificationOut } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/transactions", label: "Transactions" },
  { href: "/destinations", label: "Destination" },
  { href: "/split-rules", label: "Split Rules" },
];

export function CustomerShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, loadingUser, logoutCustomer } = useAuth();

  const [showNotifs, setShowNotifs] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedAcct, setCopiedAcct] = useState(false);

  const { data: dashboard } = useQuery({
    queryKey: ["dashboard-nav"],
    queryFn: () => apiFetch<DashboardOut>("/dashboard"),
    enabled: Boolean(user),
  });

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiFetch<NotificationOut[]>("/notifications"),
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (!loadingUser && !user) {
      router.replace("/");
    }
  }, [loadingUser, user, router]);

  if (loadingUser || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#fbfdff]">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#33A7F5] border-t-transparent" />
      </div>
    );
  }

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const initials = `${user.first_name[0] ?? "P"}${user.last_name[0] ?? ""}`.toUpperCase();
  const sa = dashboard?.salary_account;

  const markAllRead = async () => {
    await apiFetch("/notifications/read-all", { method: "POST" });
    await queryClient.invalidateQueries({ queryKey: ["notifications"] });
  };

  const copySalaryAccount = async () => {
    if (!sa?.account_number) return;
    await navigator.clipboard.writeText(sa.account_number);
    setCopiedAcct(true);
    setTimeout(() => setCopiedAcct(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#fbfdff] pb-24 md:pb-12">
      <header className="sticky top-0 z-30 h-[64px] border-b border-[#e4e4e4] bg-white">
        <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between px-4 md:px-8">
          <BrandLogo href="/dashboard" />

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`relative px-4 py-5 text-sm font-medium transition ${
                    active
                      ? "text-[#101828]"
                      : "text-[#667085] hover:text-[#101828]"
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

          <div className="relative flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowSearchModal(true)}
              aria-label="Search transactions"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#e4e4e4] bg-white text-[#475467] hover:bg-[#f5f5f5]"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowNotifs((v) => !v);
                  setShowProfileMenu(false);
                }}
                aria-label={`Notifications (${unreadCount} unread)`}
                aria-expanded={showNotifs}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#e4e4e4] bg-white text-[#475467] hover:bg-[#f5f5f5]"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#33A7F5]" />
                )}
              </button>

              {showNotifs && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-[#e4e4e4] bg-white p-4 shadow-xl">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-[#101828]">Notifications</h2>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-xs font-medium text-[#2986C4] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 space-y-2.5 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[#667085]">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <div
                          key={n.id}
                          className={`rounded-xl border p-2.5 text-xs ${
                            n.is_read
                              ? "border-[#e4e4e4] bg-white"
                              : "border-[#b6e0fc] bg-[#EBF6FE]/50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#101828]">{n.title}</span>
                            <span className="text-[10px] text-[#667085]">
                              {formatShortDate(n.created_at)}
                            </span>
                          </div>
                          <p className="mt-1 text-[#475467]">{n.body}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowProfileMenu((v) => !v);
                  setShowNotifs(false);
                }}
                aria-expanded={showProfileMenu}
                aria-label="Account details menu"
                className="inline-flex items-center gap-2 rounded-full border border-[#e4e4e4] bg-white py-1 pl-1 pr-3 text-sm font-medium text-[#101828] hover:bg-[#f5f5f5]"
              >
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#0F324A] text-xs font-semibold text-white">
                  {initials}
                </span>
                <span className="hidden sm:inline">{user.first_name}</span>
              </button>

              {showProfileMenu && (
                <div className="absolute right-0 mt-2 w-72 rounded-2xl border border-[#e4e4e4] bg-white p-5 shadow-xl">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#0F324A] text-sm font-bold text-white">
                      {initials}
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-[#101828]">
                        {user.first_name} {user.last_name}
                      </p>
                      <p className="text-xs text-[#667085]">
                        {user.kyc_status === "approved" ? "Tier 2 · Verified" : "Tier 1 · Pending KYC"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 rounded-xl bg-[#f5f7fa] p-3">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-[#667085]">
                      Salary Collection Account
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="tabular-nums text-base font-bold text-[#101828]">
                        {sa?.account_number || "Pending KYC"}
                      </span>
                      {sa?.account_number && (
                        <button
                          type="button"
                          onClick={copySalaryAccount}
                          aria-label="Copy salary account number"
                          className="rounded-md p-1 text-[#2986C4] hover:bg-white"
                        >
                          {copiedAcct ? (
                            <Check className="h-4 w-4 text-[#0f9523]" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#475467]">
                      {sa?.account_name || `${user.first_name} ${user.last_name}`}
                    </p>
                    <p className="text-xs text-[#667085]">
                      {sa?.bank_name ? `${sa.bank_name} / PaySplit` : "Verify KYC to activate"}
                    </p>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowProfileMenu(false);
                        setShowSignOutConfirm(true);
                      }}
                      className="rounded-xl border border-[#e4e4e4] px-3 py-2 text-xs font-semibold text-[#344054] hover:bg-[#f5f5f5]"
                    >
                      Log Out
                    </button>
                    <Link
                      href="/profile"
                      onClick={() => setShowProfileMenu(false)}
                      className="inline-flex items-center justify-center rounded-xl bg-[#33A7F5] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2986C4]"
                    >
                      View Profile
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main id="main-content">{children}</main>

      {/* Mobile Bottom Pill Navigation (Figma Mobile Nav) */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed inset-x-4 bottom-3 z-30 flex items-center justify-around rounded-full border border-[#e4e4e4] bg-white/95 px-2 py-2 shadow-lg backdrop-blur md:hidden"
      >
        {[
          { href: "/dashboard", label: "Home", Icon: Home },
          { href: "/transactions", label: "History", Icon: History },
          { href: "/destinations", label: "Wallet", Icon: Wallet },
          { href: "/split-rules", label: "Split Rules", Icon: SlidersHorizontal },
          { href: "/profile", label: "Profile", Icon: UserIcon },
        ].map(({ href, label, Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 rounded-full px-3 py-1 text-[11px] font-medium ${
                active ? "text-[#33A7F5]" : "text-[#667085]"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Sign Out Confirmation Modal (WhatsApp Screenshot #42) */}
      <Modal
        open={showSignOutConfirm}
        onClose={() => setShowSignOutConfirm(false)}
        title="Sign out of Paysplit?"
        subtitle="If you sign out you'll need to sign in again to access your account."
        maxWidthClass="max-w-[420px]"
      >
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setShowSignOutConfirm(false)}
            className="h-11 rounded-xl border border-[#d0d5dd] bg-white text-sm font-semibold text-[#344054] hover:bg-[#f5f5f5]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void logoutCustomer("/")}
            className="h-11 rounded-xl bg-[#33A7F5] text-sm font-semibold text-white hover:bg-[#2986C4]"
          >
            Sign out
          </button>
        </div>
      </Modal>

      {/* Quick Search Modal */}
      <Modal
        open={showSearchModal}
        onClose={() => setShowSearchModal(false)}
        title="Search PaySplit"
        subtitle="Jump directly to transactions matching a reference, wallet, or recipient."
        maxWidthClass="max-w-[460px]"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setShowSearchModal(false);
            router.push(
              searchQuery.trim()
                ? `/transactions?q=${encodeURIComponent(searchQuery.trim())}`
                : "/transactions",
            );
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="global-search-input" className="mb-1.5 block text-sm font-medium text-[#344054]">
              Search term
            </label>
            <input
              id="global-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="e.g. PAY- or Emergency Buffer"
              className="h-11 w-full rounded-xl border border-[#d0d5dd] px-3.5 text-sm text-[#101828]"
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSearchModal(false)}
              className="h-10 rounded-xl border border-[#d0d5dd] px-4 text-sm font-medium text-[#344054]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#33A7F5] px-4 text-sm font-semibold text-white hover:bg-[#2986C4]"
            >
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              Search Ledger
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
