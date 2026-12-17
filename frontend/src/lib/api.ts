import type { AuthTokenResponse } from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") || "http://localhost:8000/api/v1";

export type AuthScope = "customer" | "admin";

const KEYS: Record<AuthScope, { access: string; refresh: string }> = {
  customer: { access: "ps_cust_access", refresh: "ps_cust_refresh" },
  admin: { access: "ps_adm_access", refresh: "ps_adm_refresh" },
};

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export function getStoredTokens(scope: AuthScope): { access: string | null; refresh: string | null } {
  if (typeof window === "undefined") return { access: null, refresh: null };
  return {
    access: window.localStorage.getItem(KEYS[scope].access),
    refresh: window.localStorage.getItem(KEYS[scope].refresh),
  };
}

export function storeTokens(scope: AuthScope, access: string, refresh: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEYS[scope].access, access);
  window.localStorage.setItem(KEYS[scope].refresh, refresh);
}

export function clearTokens(scope: AuthScope): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(KEYS[scope].access);
  window.localStorage.removeItem(KEYS[scope].refresh);
}

async function tryRefresh(scope: AuthScope): Promise<string | null> {
  if (scope !== "customer") return null;
  const { refresh } = getStoredTokens(scope);
  if (!refresh) return null;
  try {
    const resp = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!resp.ok) {
      clearTokens(scope);
      return null;
    }
    const data = (await resp.json()) as AuthTokenResponse;
    storeTokens(scope, data.access_token, data.refresh_token);
    return data.access_token;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    scope?: AuthScope;
    headers?: Record<string, string>;
    skipAuth?: boolean;
  } = {},
): Promise<T> {
  const scope = options.scope ?? "customer";
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  if (!options.skipAuth) {
    const { access } = getStoredTokens(scope);
    if (access) headers.Authorization = `Bearer ${access}`;
  }

  const doRequest = () =>
    fetch(`${API_BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

  let resp = await doRequest();

  if (resp.status === 401 && !options.skipAuth) {
    const nextToken = await tryRefresh(scope);
    if (nextToken) {
      headers.Authorization = `Bearer ${nextToken}`;
      resp = await doRequest();
    }
  }

  if (resp.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  const text = await resp.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!resp.ok) {
    const detail =
      typeof data === "object" && data !== null && "detail" in data
        ? String((data as { detail: unknown }).detail)
        : `Request failed (${resp.status})`;
    throw new ApiError(resp.status, detail);
  }

  return data as T;
}

export async function downloadAuthorizedFile(
  path: string,
  filename: string,
  scope: AuthScope = "customer",
): Promise<void> {
  const { access } = getStoredTokens(scope);
  const resp = await fetch(`${API_BASE}${path}`, {
    headers: access ? { Authorization: `Bearer ${access}` } : {},
  });
  if (!resp.ok) {
    throw new ApiError(resp.status, "Failed to download file");
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
