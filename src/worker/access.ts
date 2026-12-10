/**
 * Validation of Cloudflare Access JWTs (header `Cf-Access-Jwt-Assertion`).
 *
 * When the Worker sits behind a Cloudflare Access application, Access injects a
 * signed JWT into every request it lets through. Validating it in the Worker
 * (signature RS256 against the team's JWKS, `aud`, `iss`, `exp`/`nbf`) means the
 * backend itself enforces authentication, even if a route is reached without
 * going through Access (e.g. a workers.dev or preview URL left unprotected).
 */

const TEAM_DOMAIN_RE = /^[a-z0-9-]+\.cloudflareaccess\.com$/;
const JWKS_TTL_MS = 60 * 60_000;
const CLOCK_SKEW_S = 60;

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

const jwksCache = new Map<string, { at: number; keys: Map<string, CryptoKey> }>();

export function isValidTeamDomain(domain: string | undefined): domain is string {
  return !!domain && TEAM_DOMAIN_RE.test(domain);
}

/** For tests: forget cached keys. */
export function clearJwksCache(): void {
  jwksCache.clear();
}

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJson(segment: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(segment))) as Record<string, unknown>;
}

async function loadKeys(teamDomain: string, fetcher: typeof fetch, now: number, force = false): Promise<Map<string, CryptoKey>> {
  const cached = jwksCache.get(teamDomain);
  if (cached && !force && now - cached.at < JWKS_TTL_MS) return cached.keys;
  const res = await fetcher(`https://${teamDomain}/cdn-cgi/access/certs`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`JWKS indisponível (HTTP ${res.status})`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const k of body.keys ?? []) {
    if (k.kty !== "RSA" || !k.kid) continue;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    keys.set(k.kid, key);
  }
  jwksCache.set(teamDomain, { at: now, keys });
  return keys;
}

export type AccessResult = { ok: true; email: string | null } | { ok: false; reason: string };

export async function verifyAccessJwt(
  token: string,
  cfg: { teamDomain: string; aud: string },
  opts: { fetcher?: typeof fetch; now?: number } = {},
): Promise<AccessResult> {
  const fetcher = opts.fetcher ?? fetch.bind(globalThis);
  const nowMs = opts.now ?? Date.now();
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "formato inválido" };
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = decodeJson(parts[0]!);
    payload = decodeJson(parts[1]!);
  } catch {
    return { ok: false, reason: "formato inválido" };
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return { ok: false, reason: "algoritmo não suportado" };

  let keys = await loadKeys(cfg.teamDomain, fetcher, nowMs);
  let key = keys.get(header.kid);
  if (!key) {
    // Key rotation: refresh once.
    keys = await loadKeys(cfg.teamDomain, fetcher, nowMs, true);
    key = keys.get(header.kid);
  }
  if (!key) return { ok: false, reason: "chave desconhecida" };

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlToBytes(parts[2]!),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) return { ok: false, reason: "assinatura inválida" };

  const nowS = Math.floor(nowMs / 1000);
  const aud = payload.aud;
  const audOk = Array.isArray(aud) ? aud.includes(cfg.aud) : aud === cfg.aud;
  if (!audOk) return { ok: false, reason: "audiência (aud) incorreta" };
  if (payload.iss !== `https://${cfg.teamDomain}`) return { ok: false, reason: "emissor (iss) incorreto" };
  if (typeof payload.exp !== "number" || payload.exp + CLOCK_SKEW_S < nowS) return { ok: false, reason: "expirado" };
  if (typeof payload.nbf === "number" && payload.nbf - CLOCK_SKEW_S > nowS) return { ok: false, reason: "ainda não válido" };
  return { ok: true, email: typeof payload.email === "string" ? payload.email : null };
}
