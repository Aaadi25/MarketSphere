"use client";
const RAW = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
export const API_URL = (/^https?:\/\//.test(RAW) ? RAW : `https://${RAW}`).replace(/\/$/, "");

export type User = { id: string; email: string; name: string; role: "customer" | "seller" | "warehouse" | "support" | "admin"; sellerId: string | null };
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { path: string; message: string }[]) { super(message); }
}

const store = {
  get: () => (typeof window === "undefined" ? null : JSON.parse(localStorage.getItem("ms_session") || "null")),
  set: (s: unknown) => (s ? localStorage.setItem("ms_session", JSON.stringify(s)) : localStorage.removeItem("ms_session")),
};
export const session = store;

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const s = store.get();
  if (!s?.refreshToken) return false;
  refreshing ??= fetch(`${API_URL}/api/v1/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: s.refreshToken }) })
    .then(async (r) => { if (!r.ok) { store.set(null); return false; } store.set(await r.json()); return true; })
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

/** Typed fetch wrapper: bearer auth, one silent refresh on 401, consistent error envelope. */
export async function api<T = any>(path: string, init: RequestInit & { json?: unknown; idempotencyKey?: string } = {}, retried = false): Promise<T> {
  const s = store.get();
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (init.json !== undefined) headers["Content-Type"] = "application/json";
  if (s?.accessToken) headers.Authorization = `Bearer ${s.accessToken}`;
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  let r: Response;
  try {
    r = await fetch(`${API_URL}/api/v1${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  } catch {
    throw new ApiError(0, "NETWORK", "Can't reach the server. The API may be waking up, retry in a few seconds.");
  }
  if (r.status === 401 && !retried && s?.refreshToken && (await refresh())) return api(path, init, true);
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? "ERROR", body?.error?.message ?? "Request failed", body?.error?.details);
  return body as T;
}

export const money = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
