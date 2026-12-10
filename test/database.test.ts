import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "./helpers";
import { ValidationError, parseManualImport } from "../src/modules/discovery/manual-import";
import { getDiscovery, upsertDiscoveries } from "../src/modules/discovery/repository";
import { reserveDailyCalls } from "../src/modules/sources/usage";

beforeEach(resetDb);

const NOW = "2026-12-10T09:00:00.000Z";

describe("migrations", () => {
  it("creates every Sprint 1 table", async () => {
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
    const names = results.map((r) => r.name);
    for (const t of [
      "sources",
      "discoveries",
      "discovery_metrics",
      "trends",
      "trend_evidence",
      "opportunities",
      "saved_ideas",
      "experiments",
      "scan_runs",
      "settings",
      "api_usage",
    ]) {
      expect(names).toContain(t);
    }
  });
  it("seeds the connector registry", async () => {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM sources").first<{ n: number }>();
    expect(row?.n).toBe(7);
  });
});

describe("manual import + deduplication", () => {
  it("imports a TikTok link, records metrics, and deduplicates variants of the same URL", async () => {
    const input = parseManualImport(
      {
        url: "https://www.tiktok.com/@creator/video/7311111111111111111?is_from_webapp=1",
        title: "Pokémon but AI chooses my team",
        country: "US",
        category: "creative_formats",
        metrics: { views: 120000, likes: "4500", shares: null },
      },
      NOW,
    );
    const first = await upsertDiscoveries(env.DB, [input], NOW);
    expect(first.created).toBe(1);
    expect(first.metricSnapshots).toBe(1);

    const again = parseManualImport(
      { url: "tiktok.com/@CREATOR/video/7311111111111111111", title: "Pokémon but AI chooses my team", metrics: { views: 150000 } },
      "2026-12-11T09:00:00.000Z",
    );
    const second = await upsertDiscoveries(env.DB, [again], "2026-12-11T09:00:00.000Z");
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);

    const id = first.ids.get(input.normalizedUrl)!.id;
    const d = await getDiscovery(env.DB, id);
    expect(d?.country).toBe("US"); // manual classification preserved
    expect(d?.metrics).toEqual({ views: 150000, likes: null, comments: null, shares: null, saves: null });
    const hist = await env.DB.prepare("SELECT COUNT(*) AS n FROM discovery_metrics WHERE discovery_id = ?1").bind(id).first<{ n: number }>();
    expect(hist?.n).toBe(2); // history preserved for temporal comparison
  });

  it("stores unavailable metrics as NULL, never 0", async () => {
    const input = parseManualImport({ url: "https://example.com/post/1", title: "Sem métricas" }, NOW);
    const res = await upsertDiscoveries(env.DB, [input], NOW);
    expect(res.metricSnapshots).toBe(0);
    const d = await getDiscovery(env.DB, res.ids.get(input.normalizedUrl)!.id);
    expect(d?.metrics).toBeNull();
  });

  it("deduplicates inside a single batch", async () => {
    const a = parseManualImport({ url: "https://youtu.be/abcdefghijk", title: "A" }, NOW);
    const b = parseManualImport({ url: "https://www.youtube.com/watch?v=abcdefghijk&t=3", title: "A" }, NOW);
    const res = await upsertDiscoveries(env.DB, [a, b], NOW);
    expect(res.created).toBe(1);
  });

  it("validates input and explains the problems", () => {
    expect(() => parseManualImport({ url: "javascript:x", title: "" }, NOW)).toThrow(ValidationError);
    try {
      parseManualImport({ url: "https://x.com/a", title: "t", country: "FR", metrics: { views: -1 } }, NOW);
    } catch (e) {
      expect((e as ValidationError).issues.join(" ")).toMatch(/country/);
      expect((e as ValidationError).issues.join(" ")).toMatch(/metrics.views/);
    }
  });
});

describe("daily API budget", () => {
  it("never allows more than the limit, even when exhausted", async () => {
    const now = new Date(NOW);
    const results: boolean[] = [];
    for (let i = 0; i < 25; i++) results.push(await reserveDailyCalls(env.DB, "youtube", "search.list", 20, now, 100));
    expect(results.filter(Boolean)).toHaveLength(20);
    const row = await env.DB.prepare("SELECT calls, units FROM api_usage WHERE source_id = 'youtube' AND day = '2026-12-10'").first<{ calls: number; units: number }>();
    expect(row).toEqual({ calls: 20, units: 2000 });
    // A new UTC day has a fresh budget.
    expect(await reserveDailyCalls(env.DB, "youtube", "search.list", 20, new Date("2026-12-11T00:00:01Z"), 100)).toBe(true);
  });
});
