import type { ApiError } from "../shared/api";

const TOKEN_KEY = "radar-ticos:admin-token";

export const adminToken = {
  get: () => localStorage.getItem(TOKEN_KEY) ?? "",
  set: (v: string) => (v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY)),
};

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
  if (token && init.method && init.method !== "GET") headers.set("authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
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
    throw new ApiRequestError(res.status, err?.error ?? `Erro HTTP ${res.status}`, err?.details);
  }
  return data as T;
}
