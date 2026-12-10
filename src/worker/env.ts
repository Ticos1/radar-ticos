/** Bindings and variables available to the Worker. Secrets are optional by design. */
export interface AppEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string; // "production" | "development" | "test"
  /** Secret. YouTube Data API v3 key. Absent → YouTube connector reports needs_credentials. */
  YOUTUBE_API_KEY?: string;
  /** Secret. Required in production for write endpoints (Bearer token). */
  ADMIN_TOKEN?: string;
  YOUTUBE_SEARCH_DAILY_BUDGET?: string;
  YOUTUBE_SEARCH_PER_RUN?: string;
  /** "true" enables the YouTube connector. Kept "false" until the first production CPU measurement. */
  YOUTUBE_ENABLED?: string;
  /** Cloudflare Access team domain, e.g. "myteam.cloudflareaccess.com" (enables Access JWT validation). */
  ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access application audience (AUD) tag. */
  ACCESS_AUD?: string;
  /** Optional Workers Rate Limiting binding (per-IP first line of defence). */
  API_RATE_LIMITER?: RateLimit;
}

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {}
    interface GlobalProps {
      mainModule: typeof import("./index");
    }
  }
}
