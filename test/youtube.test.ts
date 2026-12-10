import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ScanLogger } from "../src/modules/core/logger";
import type { CollectContext, CollectResult } from "../src/modules/sources/connector";
import { createYouTubeConnector, videoToDiscovery, youtubeLimits } from "../src/modules/youtube/connector";
import { DEFAULT_YOUTUBE_QUERIES, planQueries } from "../src/modules/youtube/queries";
import { fakeFetch, jsonResponse, testEnv, resetDb } from "./helpers";

beforeEach(resetDb);

const NOW = new Date("2026-12-10T09:00:00.000Z");

function video(id: string, stats: Record<string, string> | undefined) {
  return {
    id,
    snippet: { title: `Pokemon AI game ${id}`, description: "desc", channelId: `ch-${id}`, channelTitle: `Channel ${id}`, publishedAt: "2026-12-05T10:00:00Z" },
    statistics: stats,
    status: { license: "creativeCommon" },
  };
}

/** Runs every step of the connector (as the scan engine would, one per invocation). */
async function collectAll(ctx: Omit<CollectContext, "cursor" | "runStartedAt">): Promise<CollectResult[]> {
  const out: CollectResult[] = [];
  let cursor: unknown = null;
  for (let i = 0; i < 20; i++) {
    const r = await createYouTubeConnector().collect({ ...ctx, cursor, runStartedAt: ctx.now.toISOString() });
    out.push(r);
    if (r.nextCursor === null) break;
    cursor = r.nextCursor;
  }
  return out;
}

describe("YouTube connector", () => {
  it("reports needs_credentials without a key and never runs", () => {
    const c = createYouTubeConnector();
    const d = c.describe(testEnv({ YOUTUBE_API_KEY: undefined }));
    expect(d.state).toBe("needs_credentials");
    expect(d.setupSteps.join(" ")).toMatch(/wrangler secret put YOUTUBE_API_KEY/);
  });

  it("caps the daily search budget at 20 even if configured higher", () => {
    expect(youtubeLimits(testEnv({ YOUTUBE_SEARCH_DAILY_BUDGET: "500" })).dailySearchBudget).toBe(20);
    expect(youtubeLimits(testEnv({ YOUTUBE_SEARCH_PER_RUN: "50" })).searchesPerRun).toBe(20);
  });

  it("rotates queries across days and covers all markets", () => {
    const seen = new Set<string>();
    for (let d = 0; d < 3; d++) for (const q of planQueries(DEFAULT_YOUTUBE_QUERIES, 10, new Date(NOW.getTime() + d * 86_400_000))) seen.add(q.id);
    expect(seen.size).toBe(DEFAULT_YOUTUBE_QUERIES.length);
    expect(new Set(DEFAULT_YOUTUBE_QUERIES.map((q) => q.regionCode))).toEqual(new Set(["US", "GB", "JP", "KR", "BR"]));
  });

  it("maps hidden statistics to null (not zero) and records license + provenance", () => {
    const d = videoToDiscovery(video("abcdefghij1", { viewCount: "1000" }) as never, DEFAULT_YOUTUBE_QUERIES[0]!, NOW.toISOString())!;
    expect(d.metrics).toEqual({ views: 1000, likes: null, comments: null, shares: null, saves: null });
    expect(d.licenseInfo).toMatch(/Creative Commons/);
    expect(d.countryBasis).toBe("search_region");
    expect(d.evidence.join(" ")).toMatch(/não o país declarado/);
  });

  it("collects via search.list + videos.list within budget, without leaking the key", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.pathname.endsWith("/search")) {
        return jsonResponse({ items: [{ id: { videoId: "aaaaaaaaaa1" } }, { id: { videoId: "bbbbbbbbbb2" } }] });
      }
      const ids = url.searchParams.get("id")!.split(",");
      return jsonResponse({ items: ids.map((id) => video(id, id === "aaaaaaaaaa1" ? { viewCount: "500", likeCount: "20" } : undefined)) });
    });
    const steps = await collectAll({
      env: testEnv({ YOUTUBE_API_KEY: "SECRET-KEY", YOUTUBE_SEARCH_PER_RUN: "3" }),
      db: env.DB,
      now: NOW,
      logger: new ScanLogger(),
      fetcher,
      maxRequests: 16,
    });
    const searches = fetcher.calls.filter((u) => u.pathname.endsWith("/search"));
    expect(searches).toHaveLength(3);
    expect(searches[0]!.searchParams.get("part")).toBe("id");
    // Small steps: at most 2 search.list per invocation.
    expect(steps[0]!.requestsMade).toBeLessThanOrEqual(3);
    const items = new Map(steps.flatMap((s) => s.items).map((i) => [i.externalId, i]));
    expect(items.size).toBe(2); // duplicates across queries collapse in storage (dedup by URL)
    expect(items.get("bbbbbbbbbb2")!.metrics).toBeNull();
    expect(steps.flatMap((s) => s.coverage)).toHaveLength(3);
    expect(JSON.stringify(steps)).not.toContain("SECRET-KEY");
  });

  it("stops at the daily budget and marks the result as truncated", async () => {
    const fetcher = fakeFetch((url) => (url.pathname.endsWith("/search") ? jsonResponse({ items: [] }) : jsonResponse({ items: [] })));
    const ctx = { db: env.DB, now: NOW, logger: new ScanLogger(), fetcher, maxRequests: 50 };
    const e = testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_SEARCH_DAILY_BUDGET: "4", YOUTUBE_SEARCH_PER_RUN: "3" });
    await collectAll({ ...ctx, env: e });
    const second = await collectAll({ ...ctx, env: e });
    expect(fetcher.calls.filter((u) => u.pathname.endsWith("/search"))).toHaveLength(4);
    expect(second.some((s) => s.truncated)).toBe(true);
    expect(second.flatMap((s) => s.warnings).join(" ")).toMatch(/Orçamento diário/);
  });

  it("does not retry quota errors, stops the run, and redacts the key from errors", async () => {
    const fetcher = fakeFetch(() => jsonResponse({ error: { errors: [{ reason: "quotaExceeded" }] }, key: "SECRET-KEY" }, 403));
    const err = await createYouTubeConnector()
      .collect({ env: testEnv({ YOUTUBE_API_KEY: "SECRET-KEY" }), db: env.DB, now: NOW, logger: new ScanLogger(), fetcher, maxRequests: 16, cursor: null, runStartedAt: NOW.toISOString() })
      .catch((e: Error) => e);
    expect(fetcher.calls).toHaveLength(1); // no retry, no further queries
    expect(String(err)).toMatch(/quotaExceeded/);
    expect(String(err)).not.toContain("SECRET-KEY");
  });

  it("throws when every search fails (so the source counts as failed)", async () => {
    const fetcher = fakeFetch(() => new Response("boom", { status: 500 }));
    await expect(
      createYouTubeConnector().collect({
        env: testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_SEARCH_PER_RUN: "2" }),
        db: env.DB,
        now: NOW,
        logger: new ScanLogger(),
        fetcher,
        maxRequests: 16,
        cursor: null,
        runStartedAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(/falharam/);
  });
});
