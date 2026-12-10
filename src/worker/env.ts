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
}

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {}
    interface GlobalProps {
      mainModule: typeof import("./index");
    }
  }
}
