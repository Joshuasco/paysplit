"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { apiFetch, clearTokens, getStoredTokens, storeTokens } from "@/lib/api";
import type { AdminOut, AuthTokenResponse, UserOut } from "@/lib/types";

interface AuthContextValue {
  user: UserOut | null;
  admin: AdminOut | null;
  loadingUser: boolean;
  loadingAdmin: boolean;
  refreshUser: () => Promise<UserOut | null>;
  refreshAdmin: () => Promise<AdminOut | null>;
  setCustomerSession: (bundle: AuthTokenResponse) => void;
  setAdminSession: (bundle: AuthTokenResponse) => void;
  logoutCustomer: (redirectTo?: string) => Promise<void>;
  logoutAdmin: (redirectTo?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<UserOut | null>(null);
  const [admin, setAdmin] = useState<AdminOut | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [loadingAdmin, setLoadingAdmin] = useState(true);

  const refreshUser = useCallback(async (): Promise<UserOut | null> => {
    const { access } = getStoredTokens("customer");
    if (!access) {
      setUser(null);
      setLoadingUser(false);
      return null;
    }
    try {
      const profile = await apiFetch<UserOut>("/profile", { scope: "customer" });
      setUser(profile);
      return profile;
    } catch {
      clearTokens("customer");
      setUser(null);
      return null;
    } finally {
      setLoadingUser(false);
    }
  }, []);

  const refreshAdmin = useCallback(async (): Promise<AdminOut | null> => {
    const { access } = getStoredTokens("admin");
    if (!access) {
      setAdmin(null);
      setLoadingAdmin(false);
      return null;
    }
    try {
      const profile = await apiFetch<AdminOut>("/admin/auth/me", { scope: "admin" });
      setAdmin(profile);
      return profile;
    } catch {
      clearTokens("admin");
      setAdmin(null);
      return null;
    } finally {
      setLoadingAdmin(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
    void refreshAdmin();
  }, [refreshUser, refreshAdmin]);

  const setCustomerSession = useCallback((bundle: AuthTokenResponse) => {
    storeTokens("customer", bundle.access_token, bundle.refresh_token);
    if (bundle.user) setUser(bundle.user);
    setLoadingUser(false);
  }, []);

  const setAdminSession = useCallback((bundle: AuthTokenResponse) => {
    storeTokens("admin", bundle.access_token, bundle.refresh_token);
    if (bundle.admin) setAdmin(bundle.admin);
    setLoadingAdmin(false);
  }, []);

  const logoutCustomer = useCallback(
    async (redirectTo = "/") => {
      const { refresh } = getStoredTokens("customer");
      try {
        if (refresh) {
          await apiFetch("/auth/logout", {
            method: "POST",
            scope: "customer",
            body: { refresh_token: refresh },
          });
        }
      } catch {
        // Proceed with local token cleanup regardless
      } finally {
        clearTokens("customer");
        setUser(null);
        router.push(redirectTo);
      }
    },
    [router],
  );

  const logoutAdmin = useCallback(
    (redirectTo = "/admin/login") => {
      clearTokens("admin");
      setAdmin(null);
      router.push(redirectTo);
    },
    [router],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        admin,
        loadingUser,
        loadingAdmin,
        refreshUser,
        refreshAdmin,
        setCustomerSession,
        setAdminSession,
        logoutCustomer,
        logoutAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
