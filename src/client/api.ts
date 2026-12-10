import type { ApiError } from "../shared/api";

/**
 * The admin token lives in sessionStorage (this tab only; cleared when the tab is
 * closed) — never in localStorage. It is only a carrier: every authorization
 * decision is made by the Worker. With Cloudflare Access in front of the app no
 * token is needed (the Access cookie/JWT authenticates each request).
 */
const TOKEN_KEY = "radar-ticos:admin-token";
try {
  localStorage.removeItem(TOKEN_KEY); // remove the token persisted by Sprint 1
} catch {
  /* storage unavailable */
}

export const adminToken = {
  get: (): string => {
    try {
      return sessionStorage.getItem(TOKEN_KEY) ?? "";
    } catch {
      return "";
    }
  },
  set: (v: string) => {
    try {
      if (v) sessionStorage.setItem(TOKEN_KEY, v);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage unavailable */
    }
  },
};

export const AUTH_EVENT = "radar-ticos:auth-required";
export interface AuthRequiredDetail {
  status: number;
  message: string;
  auth?: ApiError["auth"];
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("content-type", "application/json");
  const token = adminToken.get();
  if (token) headers.set("authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiRequestError(0, "Sem conexão com o servidor. Verifique se o Worker está rodando.");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiRequestError(res.status, `Resposta inesperada do servidor (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    const err = data as ApiError | null;
    const message = err?.error ?? `Erro HTTP ${res.status}`;
    if (res.status === 401 || res.status === 503) {
      window.dispatchEvent(new CustomEvent<AuthRequiredDetail>(AUTH_EVENT, { detail: { status: res.status, message, auth: err?.auth } }));
    }
    if (res.status === 429) {
      const retry = res.headers.get("retry-after");
      throw new ApiRequestError(429, `${message}${retry ? ` (tente em ${retry}s)` : ""}`, err?.details);
    }
    throw new ApiRequestError(res.status, message, err?.details);
  }
  return data as T;
}
