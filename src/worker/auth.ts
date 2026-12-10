import { HttpError } from "../modules/core/errors";
import { isValidTeamDomain, verifyAccessJwt } from "./access";
import type { AppEnv } from "./env";

/**
 * Backend authorization for every private API route (A1).
 *
 * Accepted credentials (any one is enough):
 *  1. Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) — recommended in production,
 *     enabled by setting ACCESS_TEAM_DOMAIN and ACCESS_AUD;
 *  2. `Authorization: Bearer <ADMIN_TOKEN>` — the secret set with `wrangler secret put`.
 *
 * The browser UI only *carries* the token; the decision is always made here.
 * Fail-closed: in production with no mechanism configured every private route
 * answers 503. Only local development/tests with nothing configured are open.
 */

export type AuthMethod = "access" | "token" | "dev-open";
export type AuthOutcome =
  | { ok: true; method: AuthMethod; subject: string | null }
  | { ok: false; status: 401 | 503; message: string; credentialPresented: boolean };

export interface AuthConfig {
  accessConfigured: boolean;
  tokenConfigured: boolean;
}

export function authConfig(env: AppEnv): AuthConfig {
  return {
    accessConfigured: isValidTeamDomain(env.ACCESS_TEAM_DOMAIN) && !!env.ACCESS_AUD,
    tokenConfigured: !!env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 16,
  };
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  // Compare against itself when lengths differ to keep timing independent of the secret's content.
  const other = ab.length === bb.length ? bb : ab;
  let diff = ab.length === bb.length ? 0 : 1;
  for (let i = 0; i < ab.length; i++) diff |= ab[i]! ^ other[i]!;
  return diff === 0;
}

const isProduction = (env: AppEnv) => (env.APP_ENV ?? "production") === "production";

export async function authenticate(request: Request, env: AppEnv, opts: { fetcher?: typeof fetch } = {}): Promise<AuthOutcome> {
  const cfg = authConfig(env);
  const jwt = request.headers.get("cf-access-jwt-assertion");
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const credentialPresented = !!jwt || !!bearer;

  if (!cfg.accessConfigured && !cfg.tokenConfigured) {
    if (env.ADMIN_TOKEN && env.ADMIN_TOKEN.length < 16) {
      return { ok: false, status: 503, message: "ADMIN_TOKEN muito curto (mínimo 16 caracteres). Gere outro (veja docs/DEPLOYMENT.md).", credentialPresented };
    }
    if (isProduction(env)) {
      return {
        ok: false,
        status: 503,
        message: "Autenticação não configurada: defina Cloudflare Access (ACCESS_TEAM_DOMAIN + ACCESS_AUD) ou o secret ADMIN_TOKEN (veja docs/DEPLOYMENT.md).",
        credentialPresented,
      };
    }
    return { ok: true, method: "dev-open", subject: null };
  }

  if (cfg.accessConfigured && jwt) {
    try {
      const r = await verifyAccessJwt(jwt, { teamDomain: env.ACCESS_TEAM_DOMAIN!, aud: env.ACCESS_AUD! }, { fetcher: opts.fetcher });
      if (r.ok) return { ok: true, method: "access", subject: r.email };
    } catch (err) {
      console.warn(JSON.stringify({ app: "radar-ticos", event: "access_jwks_error", msg: err instanceof Error ? err.message : String(err) }));
    }
  }
  if (cfg.tokenConfigured && bearer && timingSafeEqual(bearer, env.ADMIN_TOKEN!)) {
    return { ok: true, method: "token", subject: null };
  }
  return {
    ok: false,
    status: 401,
    message: credentialPresented ? "Credencial inválida." : "Autenticação necessária.",
    credentialPresented,
  };
}

export class AuthError extends HttpError {
  constructor(
    readonly outcome: Extract<AuthOutcome, { ok: false }>,
    readonly config: AuthConfig,
  ) {
    super(outcome.status, outcome.message);
  }
}
