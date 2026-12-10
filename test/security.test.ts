import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY, headersFileContent } from "../src/shared/security-headers";
import { clearJwksCache, verifyAccessJwt } from "../src/worker/access";
import { handleApi, ruleFor } from "../src/worker/api";
import { RATE_RULES } from "../src/worker/rate-limit";
import type { AppEnv } from "../src/worker/env";
import { jsonResponse, resetDb, testEnv } from "./helpers";

beforeEach(async () => {
  await resetDb();
  clearJwksCache();
});

const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
const TOKEN = "correct-horse-battery-staple-42";
const prod = (extra: Partial<AppEnv> = {}) => testEnv({ APP_ENV: "production", ADMIN_TOKEN: TOKEN, ...extra });
const req = (path: string, init: RequestInit & { ip?: string } = {}) => {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", init.ip ?? "198.51.100.7");
  return new Request(`https://radar.test${path}`, { ...init, headers });
};
const bearer = (t = TOKEN) => ({ authorization: `Bearer ${t}` });

/** Every private route, with representative methods. */
const PRIVATE_ROUTES: [string, string][] = [
  ["GET", "/api/session"],
  ["GET", "/api/dashboard"],
  ["GET", "/api/discoveries"],
  ["GET", "/api/discoveries/0123456789abcdef"],
  ["POST", "/api/discoveries/manual"],
  ["GET", "/api/trends"],
  ["GET", "/api/opportunities"],
  ["PATCH", "/api/opportunities/0123456789abcdef"],
  ["GET", "/api/connectors"],
  ["GET", "/api/scans"],
  ["GET", "/api/scans/0123456789abcdef"],
  ["POST", "/api/scans"],
  ["POST", "/api/scans/advance"],
  ["GET", "/api/settings/scoring-weights"],
  ["PUT", "/api/settings/scoring-weights"],
  ["GET", "/api/settings/youtube-queries"],
  ["PUT", "/api/settings/youtube-queries"],
  ["GET", "/api/saved-ideas"],
  ["POST", "/api/saved-ideas"],
  ["GET", "/api/experiments"],
  ["POST", "/api/experiments"],
  ["POST", "/api/demo"],
  ["DELETE", "/api/demo"],
  ["GET", "/api/nope"],
];

describe("A1 — every private route requires backend authentication", () => {
  it.each(PRIVATE_ROUTES)("%s %s → 401 without credentials", async (method, path) => {
    const res = await handleApi(req(path, { method }), prod(), ctx);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string; auth: { tokenConfigured: boolean } };
    expect(body.auth.tokenConfigured).toBe(true);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  it("saved ideas, experiments and scan logs are not readable without auth, even with demo/dev-like params", async () => {
    for (const p of ["/api/saved-ideas", "/api/experiments", "/api/scans?limit=100", "/api/dashboard?demo=1"]) {
      expect((await handleApi(req(p), prod(), ctx)).status).toBe(401);
    }
  });

  it("valid bearer is accepted on reads; invalid or malformed tokens are rejected", async () => {
    expect((await handleApi(req("/api/saved-ideas", { headers: bearer() }), prod(), ctx)).status).toBe(200);
    expect((await handleApi(req("/api/experiments", { headers: bearer() }), prod(), ctx)).status).toBe(200);
    expect((await handleApi(req("/api/scans", { headers: bearer() }), prod(), ctx)).status).toBe(200);
    expect((await handleApi(req("/api/saved-ideas", { headers: bearer("wrong-token-wrong-token-xx") }), prod(), ctx)).status).toBe(401);
    expect((await handleApi(req("/api/saved-ideas", { headers: { authorization: TOKEN } }), prod(), ctx)).status).toBe(401); // no "Bearer "
    expect((await handleApi(req("/api/saved-ideas", { headers: bearer(TOKEN.slice(0, -1)) }), prod(), ctx)).status).toBe(401);
  });

  it("production with nothing configured answers 503 on every private route (fail closed)", async () => {
    const e = testEnv({ APP_ENV: "production", ADMIN_TOKEN: undefined, ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined });
    for (const [method, path] of PRIVATE_ROUTES) expect((await handleApi(req(path, { method }), e, ctx)).status).toBe(503);
  });

  it("a too-short ADMIN_TOKEN is refused as configuration", async () => {
    const res = await handleApi(req("/api/dashboard", { headers: bearer("short") }), testEnv({ APP_ENV: "production", ADMIN_TOKEN: "short" }), ctx);
    expect(res.status).toBe(503);
  });

  it("APP_ENV missing is treated as production", async () => {
    const res = await handleApi(req("/api/dashboard"), testEnv({ APP_ENV: undefined, ADMIN_TOKEN: undefined }), ctx);
    expect(res.status).toBe(503);
  });

  it("health is public and reveals no configuration", async () => {
    const res = await handleApi(req("/api/health"), prod(), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, app: "radar-ticos", database: "ok" });
  });
});

describe("A1 — Cloudflare Access JWT", () => {
  const TEAM = "ticos-team.cloudflareaccess.com";
  const AUD = "aud-tag-123";
  let keys: CryptoKeyPair;
  let jwk: JsonWebKey;

  const b64url = (data: ArrayBuffer | Uint8Array | string) => {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  async function sign(payload: Record<string, unknown>, key = keys.privateKey, kid = "k1") {
    const head = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
    const body = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
  }
  const jwks = () => async () => jsonResponse({ keys: [{ ...jwk, kid: "k1", alg: "RS256" }] });
  const nowS = () => Math.floor(Date.now() / 1000);
  const good = () => ({ aud: [AUD], iss: `https://${TEAM}`, exp: nowS() + 600, iat: nowS(), email: "owner@example.com" });
  const accessEnv = () => testEnv({ APP_ENV: "production", ADMIN_TOKEN: undefined, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD });

  beforeEach(async () => {
    keys = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    jwk = (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey;
  });

  it("accepts a valid Access JWT on private routes", async () => {
    const token = await sign(good());
    const res = await handleApi(req("/api/saved-ideas", { headers: { "cf-access-jwt-assertion": token } }), accessEnv(), ctx, { accessFetcher: jwks() as unknown as typeof fetch });
    expect(res.status).toBe(200);
  });

  it.each([
    ["wrong audience", { aud: ["other"] }],
    ["wrong issuer", { iss: "https://evil.cloudflareaccess.com" }],
    ["expired", { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ["not yet valid", { nbf: Math.floor(Date.now() / 1000) + 3600 }],
  ])("rejects a JWT with %s", async (_label, patch) => {
    const token = await sign({ ...good(), ...patch });
    const r = await verifyAccessJwt(token, { teamDomain: TEAM, aud: AUD }, { fetcher: jwks() as unknown as typeof fetch });
    expect(r.ok).toBe(false);
  });

  it("rejects a JWT signed by another key and a tampered payload", async () => {
    const other = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const forged = await sign(good(), other.privateKey);
    expect((await verifyAccessJwt(forged, { teamDomain: TEAM, aud: AUD }, { fetcher: jwks() as unknown as typeof fetch })).ok).toBe(false);
    const valid = await sign(good());
    const [h, , sgn] = valid.split(".");
    const tampered = `${h}.${b64url(JSON.stringify({ ...good(), email: "attacker@example.com" }))}.${sgn}`;
    expect((await verifyAccessJwt(tampered, { teamDomain: TEAM, aud: AUD }, { fetcher: jwks() as unknown as typeof fetch })).ok).toBe(false);
    const none = `${b64url(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64url(JSON.stringify(good()))}.`;
    expect((await verifyAccessJwt(none, { teamDomain: TEAM, aud: AUD }, { fetcher: jwks() as unknown as typeof fetch })).ok).toBe(false);
  });

  it("an invalid JWT gives 401 at the API, and an invalid team domain disables Access", async () => {
    const res = await handleApi(req("/api/dashboard", { headers: { "cf-access-jwt-assertion": "a.b.c" } }), accessEnv(), ctx, { accessFetcher: jwks() as unknown as typeof fetch });
    expect(res.status).toBe(401);
    const bad = testEnv({ APP_ENV: "production", ADMIN_TOKEN: undefined, ACCESS_TEAM_DOMAIN: "evil.example.com", ACCESS_AUD: AUD });
    expect((await handleApi(req("/api/dashboard"), bad, ctx)).status).toBe(503);
  });
});

describe("M3 — rate limiting in the backend", () => {
  it("blocks an IP after repeated invalid credentials, even if it later sends the right token", async () => {
    for (let i = 0; i < RATE_RULES.authFailure.limit; i++) {
      expect((await handleApi(req("/api/dashboard", { headers: bearer("wrong-token-wrong-token-xx") }), prod(), ctx)).status).toBe(401);
    }
    const blocked = await handleApi(req("/api/dashboard", { headers: bearer() }), prod(), ctx);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    // Another IP is unaffected.
    expect((await handleApi(req("/api/dashboard", { headers: bearer(), ip: "203.0.113.9" }), prod(), ctx)).status).toBe(200);
  });

  it("requests without any credential are not counted as auth failures", async () => {
    for (let i = 0; i < RATE_RULES.authFailure.limit + 3; i++) await handleApi(req("/api/dashboard"), prod(), ctx);
    expect((await handleApi(req("/api/dashboard", { headers: bearer() }), prod(), ctx)).status).toBe(200);
  });

  it("limits scan creation per hour and blocks concurrent scans with 409", async () => {
    const post = () => handleApi(req("/api/scans", { method: "POST", headers: bearer() }), prod(), ctx);
    expect((await post()).status).toBe(202);
    const dup = await post();
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as { details: { runId: string } }).details.runId).toBeTruthy();
    for (let i = 2; i < RATE_RULES.scanEnqueue.limit; i++) await post();
    expect((await post()).status).toBe(429);
  });

  it("limits manual imports", async () => {
    const body = JSON.stringify({ url: "https://example.com/a", title: "Pokemon x" });
    let last = 0;
    for (let i = 0; i <= RATE_RULES.manualImport.limit; i++) {
      last = (await handleApi(req("/api/discoveries/manual", { method: "POST", headers: bearer(), body }), prod(), ctx)).status;
    }
    expect(last).toBe(429);
  });

  it("maps routes to the right rule", () => {
    expect(ruleFor("POST", "/api/scans")).toBe(RATE_RULES.scanEnqueue);
    expect(ruleFor("POST", "/api/scans/advance")).toBe(RATE_RULES.scanAdvance);
    expect(ruleFor("POST", "/api/discoveries/manual")).toBe(RATE_RULES.manualImport);
    expect(ruleFor("PUT", "/api/settings/scoring-weights")).toBe(RATE_RULES.write);
    expect(ruleFor("GET", "/api/dashboard")).toBe(RATE_RULES.read);
  });
});

describe("M4 — security headers", () => {
  const expectHeaders = (res: Response) => {
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(res.headers.get("content-security-policy")).not.toMatch(/script-src[^;]*unsafe/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("permissions-policy")).toContain("camera=()");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=");
  };

  it("API responses (success, 401, 404, 429) carry the security headers and no-store", async () => {
    expectHeaders(await handleApi(req("/api/health"), prod(), ctx));
    const unauth = await handleApi(req("/api/dashboard"), prod(), ctx);
    expectHeaders(unauth);
    expect(unauth.headers.get("cache-control")).toBe("no-store");
    expectHeaders(await handleApi(req("/api/nope", { headers: bearer() }), prod(), ctx));
  });

  it("non-API responses from the Worker carry them too", async () => {
    const res = await exports.default.fetch(new Request("https://radar.test/anything"));
    expectHeaders(res);
  });

  it("the Static Assets _headers file applies the same headers to the SPA", () => {
    const content = headersFileContent();
    expect(content.startsWith("/*\n")).toBe(true);
    expect(content).toContain(`Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`);
    expect(content).toContain("X-Frame-Options: DENY");
  });
});
