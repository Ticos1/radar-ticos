export interface FetchPolicy {
  timeoutMs: number;
  /** Extra attempts after the first one (limited retries). */
  retries: number;
  backoffMs: number;
}

export const DEFAULT_FETCH_POLICY: FetchPolicy = { timeoutMs: 10_000, retries: 1, backoffMs: 500 };

export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
    readonly url: string,
  ) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
  }
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/**
 * fetch with timeout and a bounded number of retries for transient errors
 * (network failures, timeouts, 408/429/5xx). 4xx errors such as quota/auth are
 * never retried. `redact` hides secrets (e.g. API keys) from error messages.
 */
export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  policy: FetchPolicy = DEFAULT_FETCH_POLICY,
  fetcher: typeof fetch = fetch,
  redact: (s: string) => string = (s) => s,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= policy.retries; attempt++) {
    try {
      const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(policy.timeoutMs) });
      if (!res.ok) {
        const body = redact((await res.text()).slice(0, 2000));
        const err = new HttpStatusError(res.status, body, redact(url));
        if (!RETRYABLE.has(res.status)) throw err;
        lastError = err;
      } else {
        return (await res.json()) as T;
      }
    } catch (err) {
      if (err instanceof HttpStatusError && !RETRYABLE.has(err.status)) throw err;
      lastError = err;
    }
    if (attempt < policy.retries) await sleep(policy.backoffMs * 2 ** attempt);
  }
  if (lastError instanceof Error) {
    lastError.message = redact(lastError.message);
    throw lastError;
  }
  throw new Error(redact(String(lastError)));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
