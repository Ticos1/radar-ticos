import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { YOUTUBE_DATA_POLICY } from "../src/shared/domain";
import { buildDashboard } from "../src/modules/analytics/dashboard";
import { parseManualImport } from "../src/modules/discovery/manual-import";
import { getDiscovery, listDiscoveries, upsertDiscoveries, viewHistory } from "../src/modules/discovery/repository";
import { runFullAnalysis } from "../src/modules/discovery/trend-pipeline";
import { scoreOpportunities } from "../src/modules/opportunities/generate";
import { drainScan, enqueueScan } from "../src/modules/scheduler/scan";
import type { CollectResult, SourceConnector } from "../src/modules/sources/connector";
import { createYouTubeConnector, videoToDiscovery } from "../src/modules/youtube/connector";
import { DEFAULT_YOUTUBE_QUERIES } from "../src/modules/youtube/queries";
import { YOUTUBE_RETENTION_DAYS, purgeExpiredYouTubeData } from "../src/modules/youtube/retention";
import { fakeFetch, jsonResponse, resetDb, testEnv } from "./helpers";

beforeEach(resetDb);

const NOW = new Date("2026-12-10T09:00:00.000Z");
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY).toISOString();

function video(id: string, title = `Pokemon nuzlocke random types challenge ${id}`, views = "100000") {
  return {
    id,
    snippet: { title, description: "", channelId: `ch-${id}`, channelTitle: `Channel ${id}`, publishedAt: "2026-12-05T10:00:00Z" },
    statistics: { viewCount: views, likeCount: "10" },
    status: { license: "youtube" },
  };
}
const ytItem = (id: string, at = NOW.toISOString(), title?: string, views?: string) =>
  videoToDiscovery(video(id, title, views) as never, DEFAULT_YOUTUBE_QUERIES[0]!, at)!;

const manual = (n: number, author: string, country: "US" | "JP" | "BR") =>
  parseManualImport(
    {
      url: `https://example.com/v/${n}`,
      title: `Pokemon nuzlocke random types challenge ${n}`,
      authorName: author,
      country,
      category: "gameplay_challenges",
      publishedAt: "2026-12-05T00:00:00Z",
    },
    NOW.toISOString(),
  );

describe("YouTube data provenance (III.E.4)", () => {
  it("every item from the API is tagged as non-authorized YouTube API Data, excluded from analysis", async () => {
    const d = ytItem("vid00000001");
    expect(d).toMatchObject({ analysisAllowed: false, dataPolicy: YOUTUBE_DATA_POLICY, apiDataClass: "non_authorized", ingestMethod: "api" });
    await upsertDiscoveries(env.DB, [d], NOW.toISOString());
    const row = await env.DB.prepare("SELECT analysis_allowed, data_policy, api_data_class, api_refreshed_at FROM discoveries").first();
    expect(row).toEqual({ analysis_allowed: 0, data_policy: YOUTUBE_DATA_POLICY, api_data_class: "non_authorized", api_refreshed_at: NOW.toISOString() });
    const snap = await env.DB.prepare("SELECT data_policy FROM discovery_metrics").first<{ data_policy: string }>();
    expect(snap?.data_policy).toBe(YOUTUBE_DATA_POLICY);
  });

  it("the connector is disabled with a key until YOUTUBE_ENABLED=true", () => {
    expect(createYouTubeConnector().describe(testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_ENABLED: "false" })).state).toBe("disabled");
    expect(createYouTubeConnector().describe(testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_ENABLED: undefined })).state).toBe("disabled");
    expect(createYouTubeConnector().describe(testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_ENABLED: "true" })).state).toBe("ready");
  });

  it("manually importing the same video converts the row into independent evidence (owner's own observation)", async () => {
    await upsertDiscoveries(env.DB, [ytItem("vid00000002")], NOW.toISOString());
    const m = parseManualImport({ url: "youtube.com/watch?v=vid00000002", title: "Minha observação", category: "fan_games", country: "US" }, NOW.toISOString());
    const res = await upsertDiscoveries(env.DB, [m], NOW.toISOString());
    expect(res.created).toBe(0);
    const row = await env.DB.prepare("SELECT title_original, analysis_allowed, data_policy, ingest_method FROM discoveries").first();
    expect(row).toEqual({ title_original: "Minha observação", analysis_allowed: 1, data_policy: null, ingest_method: "manual" });
  });

  it("API data never overwrites a manual row; its snapshot stays tagged (and ignored by growth)", async () => {
    const m = parseManualImport({ url: "https://www.youtube.com/watch?v=vid00000003", title: "Manual", metrics: { views: 10 } }, iso(-2));
    await upsertDiscoveries(env.DB, [m], iso(-2));
    await upsertDiscoveries(env.DB, [ytItem("vid00000003")], NOW.toISOString());
    const row = await env.DB.prepare("SELECT id, title_original, analysis_allowed FROM discoveries").first<{ id: string; title_original: string; analysis_allowed: number }>();
    expect(row).toMatchObject({ title_original: "Manual", analysis_allowed: 1 });
    const hist = await viewHistory(env.DB, [row!.id]);
    expect(hist.get(row!.id)?.map((p) => p.views)).toEqual([10]); // YouTube's 100000 is not used
  });
});

describe("separation: YouTube statistics never feed Radar Ticos scoring or trends", () => {
  it("YouTube API rows are not grouped, not counted in trends and not scored", async () => {
    // 3 independent items form a trend; 5 YouTube items with the same words and huge views must not change it.
    await upsertDiscoveries(env.DB, [manual(1, "A", "US"), manual(2, "B", "JP"), manual(3, "C", "US")], NOW.toISOString());
    await runFullAnalysis(env.DB, NOW.toISOString(), scoreOpportunities);
    const before = await env.DB.prepare("SELECT t.discovery_count, t.distinct_creators, o.score, o.score_breakdown FROM trends t JOIN opportunities o ON o.trend_id = t.id").first();

    const yt = ["ytsep000001", "ytsep000002", "ytsep000003", "ytsep000004", "ytsep000005"].map((id) => ytItem(id, NOW.toISOString(), undefined, "999999999"));
    await upsertDiscoveries(env.DB, yt, NOW.toISOString());
    await upsertDiscoveries(env.DB, yt.map((y) => ({ ...y, metricsObservedAt: iso(1), metrics: { ...y.metrics!, views: 9_999_999_999 } })), iso(1));
    await runFullAnalysis(env.DB, iso(1), scoreOpportunities);

    const ytTrend = await env.DB.prepare("SELECT COUNT(*) AS n FROM discoveries WHERE analysis_allowed = 0 AND trend_id IS NOT NULL").first<{ n: number }>();
    expect(ytTrend?.n).toBe(0);
    const evidence = await env.DB.prepare("SELECT COUNT(*) AS n FROM trend_evidence te JOIN discoveries d ON d.id = te.discovery_id WHERE d.analysis_allowed = 0").first<{ n: number }>();
    expect(evidence?.n).toBe(0);
    const after = await env.DB.prepare("SELECT t.discovery_count, t.distinct_creators, o.score, o.score_breakdown FROM trends t JOIN opportunities o ON o.trend_id = t.id").first<Record<string, unknown>>();
    expect(after?.discovery_count).toBe((before as Record<string, unknown>).discovery_count);
    expect(after?.distinct_creators).toBe((before as Record<string, unknown>).distinct_creators);
    // Growth factor stays unavailable: no independent history exists; YouTube views were ignored.
    const growth = (JSON.parse(after!.score_breakdown as string) as { key: string; value: number | null }[]).find((f) => f.key === "growth");
    expect(growth?.value).toBeNull();
    const trends = await env.DB.prepare("SELECT COUNT(*) AS n FROM trends").first<{ n: number }>();
    expect(trends?.n).toBe(1);
  });

  it("viewHistory ignores YouTube-tagged snapshots", async () => {
    await upsertDiscoveries(env.DB, [ytItem("ythist00001")], NOW.toISOString());
    await upsertDiscoveries(env.DB, [{ ...ytItem("ythist00001", iso(1)), metrics: { views: 200000, likes: null, comments: null, shares: null, saves: null } }], iso(1));
    const id = (await env.DB.prepare("SELECT id FROM discoveries").first<{ id: string }>())!.id;
    const snaps = await env.DB.prepare("SELECT COUNT(*) AS n FROM discovery_metrics").first<{ n: number }>();
    expect(snaps?.n).toBe(2);
    expect((await viewHistory(env.DB, [id])).get(id) ?? []).toEqual([]);
  });

  it("dashboard distributions and analysis totals use independent evidence only; YouTube rows are shown as original data", async () => {
    await upsertDiscoveries(env.DB, [manual(1, "A", "US"), ytItem("ytdash00001"), ytItem("ytdash00002")], NOW.toISOString());
    const dash = await buildDashboard(testEnv(), { includeDemo: false, now: NOW });
    expect(dash.totals.discoveries).toBe(3);
    expect(dash.totals.independentDiscoveries).toBe(1);
    expect(dash.totals.youtubeOriginal).toBe(2);
    expect(dash.byCountry.reduce((s, e) => s + e.count, 0)).toBe(1);
    expect(dash.byCategory.reduce((s, e) => s + e.count, 0)).toBe(1);
    const shown = dash.recentDiscoveries.filter((d) => d.dataPolicy === YOUTUBE_DATA_POLICY);
    expect(shown).toHaveLength(2);
    expect(shown[0]!.analysisAllowed).toBe(false);
    expect(shown[0]!.apiRefreshedAt).toBe(NOW.toISOString());
    expect((await listDiscoveries(env.DB, { includeDemo: false, independentOnly: true })).length).toBe(1);
  });
});

describe("YouTube retention (30 days)", () => {
  it(`deletes API rows not refreshed for ${YOUTUBE_RETENTION_DAYS} days and their statistics; keeps fresh and manual data`, async () => {
    await upsertDiscoveries(env.DB, [ytItem("ytold000001", iso(-30))], iso(-30));
    await upsertDiscoveries(env.DB, [ytItem("ytnew000001", iso(-1))], iso(-1));
    await upsertDiscoveries(env.DB, [manual(7, "M", "BR")], iso(-60));
    // An old YouTube snapshot attached to a manual row must go, the manual row stays.
    const manualId = (await env.DB.prepare("SELECT id FROM discoveries WHERE ingest_method = 'manual'").first<{ id: string }>())!.id;
    await env.DB.prepare("INSERT INTO discovery_metrics (discovery_id, observed_at, views, origin, data_policy) VALUES (?1, ?2, 5, 'api', ?3)")
      .bind(manualId, iso(-40), YOUTUBE_DATA_POLICY)
      .run();
    const r = await purgeExpiredYouTubeData(env.DB, NOW);
    expect(r.discoveriesDeleted).toBe(1);
    expect(r.metricsDeleted).toBeGreaterThanOrEqual(1);
    const left = await env.DB.prepare("SELECT external_id, ingest_method FROM discoveries ORDER BY ingest_method, external_id").all<{ external_id: string | null; ingest_method: string }>();
    expect(left.results.map((x) => x.external_id ?? x.ingest_method)).toEqual(["ytnew000001", "manual"]);
    const oldSnaps = await env.DB.prepare("SELECT COUNT(*) AS n FROM discovery_metrics WHERE data_policy = ?1 AND observed_at < ?2").bind(YOUTUBE_DATA_POLICY, iso(-29)).first<{ n: number }>();
    expect(oldSnaps?.n).toBe(0);
    expect(await getDiscovery(env.DB, manualId)).not.toBeNull();
  });

  it("the scan's first phase runs the retention cleanup and records how much was deleted", async () => {
    await upsertDiscoveries(env.DB, [ytItem("ytold000002", iso(-31))], iso(-31));
    await enqueueScan(env.DB, "manual", NOW);
    const run = await drainScan(testEnv(), { now: () => NOW, connectors: [] });
    expect(run?.retentionDeleted).toBeGreaterThanOrEqual(1);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM discoveries").first<{ n: number }>())?.n).toBe(0);
  });

  it("refresh step re-fetches stored videos and deletes those no longer available", async () => {
    await upsertDiscoveries(env.DB, [ytItem("ytkeep00001", iso(-2)), ytItem("ytgone00001", iso(-2))], iso(-2));
    const fetcher = fakeFetch((url) => {
      if (url.pathname.endsWith("/search")) return jsonResponse({ items: [] });
      const ids = url.searchParams.get("id")!.split(",");
      return jsonResponse({ items: ids.filter((id) => id !== "ytgone00001").map((id) => video(id)) });
    });
    const yt = createYouTubeConnector();
    const wrapped: SourceConnector = {
      ...yt,
      collect: (ctx) => yt.collect({ ...ctx, fetcher }) as Promise<CollectResult>,
    };
    await enqueueScan(env.DB, "manual", NOW);
    const run = await drainScan(testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_ENABLED: "true", YOUTUBE_SEARCH_PER_RUN: "1" }), { now: () => NOW, connectors: [wrapped] });
    expect(run?.status).toBe("success");
    const rows = await env.DB.prepare("SELECT external_id, api_refreshed_at FROM discoveries").all<{ external_id: string; api_refreshed_at: string }>();
    expect(rows.results).toEqual([{ external_id: "ytkeep00001", api_refreshed_at: NOW.toISOString() }]);
  });
});

describe("Brazil gap stays independent of YouTube", () => {
  it("YouTube searches in BR do not count as Brazilian coverage (no false 'underexplored')", async () => {
    const fetcher = fakeFetch((url) => (url.pathname.endsWith("/search") ? jsonResponse({ items: [] }) : jsonResponse({ items: [] })));
    const r = await createYouTubeConnector().collect({
      env: testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_SEARCH_PER_RUN: "2" }),
      db: env.DB,
      now: NOW,
      logger: new (await import("../src/modules/core/logger")).ScanLogger(),
      fetcher,
      maxRequests: 16,
      cursor: null,
      runStartedAt: NOW.toISOString(),
    });
    expect(r.coverage.length).toBeGreaterThan(0);
    expect(r.coverage.every((c) => c.startsWith("youtube_api:"))).toBe(true);
  });
});

describe("groups left without independent evidence", () => {
  it("lose their score instead of keeping a stale one", async () => {
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('coverage', ?1, ?2)")
      .bind(JSON.stringify({ "BR:gameplay_challenges": NOW.toISOString() }), NOW.toISOString())
      .run();
    await upsertDiscoveries(env.DB, [manual(1, "A", "US"), manual(2, "B", "JP"), manual(3, "C", "US")], NOW.toISOString());
    await runFullAnalysis(env.DB, NOW.toISOString(), scoreOpportunities);
    expect((await env.DB.prepare("SELECT score FROM opportunities").first<{ score: number | null }>())?.score).not.toBeNull();
    // Simulate the evidence becoming non-analysable (e.g. reclassified by a migration).
    await env.DB.prepare("UPDATE discoveries SET analysis_allowed = 0").run();
    await runFullAnalysis(env.DB, iso(1), scoreOpportunities);
    const opp = await env.DB.prepare("SELECT score, coverage FROM opportunities").first<{ score: number | null; coverage: number }>();
    expect(opp).toEqual({ score: null, coverage: 0 });
    expect((await env.DB.prepare("SELECT discovery_count, stage FROM trends").first())).toEqual({ discovery_count: 0, stage: "individual" });
  });
});
