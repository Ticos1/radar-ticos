import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { DashboardDto, ManualImportResponse } from "../src/shared/api";
import { handleApi } from "../src/worker/api";
import { testEnv, resetDb } from "./helpers";

beforeEach(resetDb);

const call = (path: string, init?: RequestInit) => exports.default.fetch(new Request(`https://radar.test${path}`, init));
const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;

describe("API", () => {
  it("health check", async () => {
    const res = await call("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, database: "ok" });
  });

  it("dashboard on an empty database shows no invented numbers", async () => {
    const res = await call("/api/dashboard");
    const d = (await res.json()) as DashboardDto;
    expect(d.totals).toEqual({ discoveries: 0, independentDiscoveries: 0, youtubeOriginal: 0, trends: 0, opportunities: 0, demoDiscoveries: 0 });
    expect(d.activeScan).toBeNull();
    expect(d.recentDiscoveries).toEqual([]);
    expect(d.byCountry).toEqual([]);
    expect(d.lastScan).toBeNull();
    expect(d.connectors.find((c) => c.id === "youtube")?.state).toBe("needs_credentials");
    expect(d.connectors.find((c) => c.id === "tiktok")?.state).toBe("manual_only");
  });

  it("manual import: creates (201), then deduplicates (200)", async () => {
    const body = { url: "https://www.instagram.com/reel/XYZ123/", title: "Pokémon AI animation", country: "KR", category: "ai_videos" };
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    const r1 = await call("/api/discoveries/manual", init);
    expect(r1.status).toBe(201);
    const j1 = (await r1.json()) as ManualImportResponse;
    expect(j1.discovery.platform).toBe("instagram");
    const r2 = await call("/api/discoveries/manual", { ...init, body: JSON.stringify({ ...body, url: "instagram.com/p/XYZ123" }) });
    expect(r2.status).toBe(200);
    expect(((await r2.json()) as ManualImportResponse).created).toBe(false);
  });

  it("M1: import without protocol is stored and returned as an absolute https URL, deduplicated with the full form", async () => {
    const post = (url: string) =>
      call("/api/discoveries/manual", { method: "POST", body: JSON.stringify({ url, title: "Pokemon short", category: "ai_videos" }) });
    const r1 = await post("youtube.com/shorts/123");
    expect(r1.status).toBe(201);
    const j1 = (await r1.json()) as ManualImportResponse;
    expect(j1.discovery.url).toBe("https://youtube.com/shorts/123");
    expect(j1.discovery.normalizedUrl).toBe("https://www.youtube.com/shorts/123"); // used only for dedup
    const r2 = await post("https://www.youtube.com/shorts/123?utm_source=x");
    expect(r2.status).toBe(200);
    const stored = await env.DB.prepare("SELECT url FROM discoveries").all<{ url: string }>();
    expect(stored.results).toHaveLength(1);
    expect(stored.results[0]!.url).toMatch(/^https:\/\//);
  });

  it("M1: rejects javascript:, data: and malformed URLs with a clear message", async () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "https://exa mple.com", "http://"]) {
      const res = await call("/api/discoveries/manual", { method: "POST", body: JSON.stringify({ url, title: "x" }) });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { details: string[] };
      expect(body.details.join(" ")).toMatch(/URL|Protocolo|link/i);
    }
  });

  it("manual import: returns 400 with details for invalid input", async () => {
    const res = await call("/api/discoveries/manual", { method: "POST", body: JSON.stringify({ url: "nope" }) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { details: string[] }).details.length).toBeGreaterThan(0);
  });

  it("production without any auth configured fails closed (503); with token requires Bearer for writes AND reads", async () => {
    const post = () => new Request("https://radar.test/api/scans", { method: "POST" });
    expect((await handleApi(post(), testEnv({ APP_ENV: "production", ADMIN_TOKEN: undefined }), ctx)).status).toBe(503);
    const prod = testEnv({ APP_ENV: "production", ADMIN_TOKEN: "s3cret-token-0123456789" });
    expect((await handleApi(post(), prod, ctx)).status).toBe(401);
    const authed = new Request("https://radar.test/api/scans", { method: "POST", headers: { authorization: "Bearer s3cret-token-0123456789" } });
    expect((await handleApi(authed, prod, ctx)).status).toBe(202);
    // Reads are private too (A1).
    expect((await handleApi(new Request("https://radar.test/api/dashboard"), prod, ctx)).status).toBe(401);
    const authedRead = new Request("https://radar.test/api/dashboard", { headers: { authorization: "Bearer s3cret-token-0123456789" } });
    expect((await handleApi(authedRead, prod, ctx)).status).toBe(200);
  });

  it("demo data is opt-in, labelled and removable", async () => {
    expect((await call("/api/demo", { method: "POST" })).status).toBe(201);
    const real = (await (await call("/api/dashboard")).json()) as DashboardDto;
    expect(real.totals.discoveries).toBe(0);
    expect(real.totals.demoDiscoveries).toBeGreaterThan(0);
    const demo = (await (await call("/api/dashboard?demo=1")).json()) as DashboardDto;
    expect(demo.recentDiscoveries.length).toBeGreaterThan(0);
    expect(demo.recentDiscoveries.every((d) => d.isDemo && d.title.startsWith("[DEMO]"))).toBe(true);
    await call("/api/demo", { method: "DELETE" });
    const after = (await (await call("/api/dashboard?demo=1")).json()) as DashboardDto;
    expect(after.totals.demoDiscoveries).toBe(0);
  });

  it("validates scoring weights", async () => {
    const bad = await call("/api/settings/scoring-weights", { method: "PUT", body: JSON.stringify({ growth: 1 }) });
    expect(bad.status).toBe(400);
  });

  it("unknown routes return 404 JSON", async () => {
    expect((await call("/api/nope")).status).toBe(404);
  });
});
