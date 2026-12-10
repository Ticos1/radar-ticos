import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { parseManualImport } from "../src/modules/discovery/manual-import";
import { upsertDiscoveries } from "../src/modules/discovery/repository";
import { acquireScanLock, releaseScanLock } from "../src/modules/scheduler/lock";
import { runScan } from "../src/modules/scheduler/scan";
import type { CollectResult, SourceConnector } from "../src/modules/sources/connector";
import { buildConnectors } from "../src/modules/sources/registry";
import { testEnv, resetDb } from "./helpers";

beforeEach(resetDb);

const NOW = new Date("2026-12-10T09:00:00.000Z");
const clock = () => NOW;

function fakeConnector(id: SourceConnector["id"], behaviour: () => Promise<CollectResult>): SourceConnector {
  return { id, name: id, mode: "api", describe: () => ({ state: "ready", message: "", setupSteps: [] }), collect: behaviour };
}
const ok = (items: CollectResult["items"] = [], extra: Partial<CollectResult> = {}): Promise<CollectResult> =>
  Promise.resolve({ items, truncated: false, warnings: [], coverage: [], requestsMade: 1, ...extra });

describe("scan lock", () => {
  it("prevents simultaneous executions and expires stale locks", async () => {
    expect(await acquireScanLock(env.DB, "run-1", NOW)).toBe(true);
    expect(await acquireScanLock(env.DB, "run-2", NOW)).toBe(false);
    expect(await acquireScanLock(env.DB, "run-2", new Date(NOW.getTime() + 16 * 60_000))).toBe(true); // TTL expired
    await releaseScanLock(env.DB, "run-1", NOW); // not the holder → no effect
    expect(await acquireScanLock(env.DB, "run-3", new Date(NOW.getTime() + 17 * 60_000))).toBe(false);
    await releaseScanLock(env.DB, "run-2", NOW);
    expect(await acquireScanLock(env.DB, "run-3", NOW)).toBe(true);
  });

  it("runScan reports locked when another scan holds the lock", async () => {
    await acquireScanLock(env.DB, "other", NOW);
    const outcome = await runScan(testEnv(), { trigger: "manual", now: clock, connectors: [] });
    expect(outcome).toEqual({ started: false, reason: "locked" });
  });
});

describe("runScan", () => {
  it("is never 'success' without credentials: real registry → no_sources", async () => {
    const outcome = await runScan(testEnv({ YOUTUBE_API_KEY: undefined }), { trigger: "cron", now: clock });
    if (!outcome.started) throw new Error("expected start");
    expect(outcome.run.status).toBe("no_sources");
    expect(outcome.run.sourcesAttempted).toBe(0);
    expect(outcome.run.sourceResults.every((r) => r.status === "skipped")).toBe(true);
    const row = await env.DB.prepare("SELECT status FROM scan_runs WHERE id = ?1").bind(outcome.run.id).first<{ status: string }>();
    expect(row?.status).toBe("no_sources");
  });

  it("is 'failed' when every attempted source fails", async () => {
    const outcome = await runScan(testEnv(), {
      trigger: "manual",
      now: clock,
      connectors: [fakeConnector("youtube", () => Promise.reject(new Error("down"))), fakeConnector("reddit", () => Promise.reject(new Error("x")))],
    });
    if (!outcome.started) throw new Error("expected start");
    expect(outcome.run.status).toBe("failed");
    expect(outcome.run.sourcesFailed).toBe(2);
  });

  it("is 'partial' when some sources fail, and enforces timeouts", async () => {
    const outcome = await runScan(testEnv(), {
      trigger: "manual",
      now: clock,
      connectorTimeoutMs: 50,
      connectors: [fakeConnector("youtube", () => ok()), fakeConnector("reddit", () => new Promise(() => {}))],
    });
    if (!outcome.started) throw new Error("expected start");
    expect(outcome.run.status).toBe("partial");
    expect(outcome.run.sourceResults.find((r) => r.sourceId === "reddit")?.message).toMatch(/tempo limite/);
  });

  it("collects, deduplicates, groups, scores and records a successful run", async () => {
    const mk = (n: number, author: string, country: "US" | "JP" | "BR") =>
      parseManualImport(
        {
          url: `https://example.com/v/${n}`,
          title: `Pokemon nuzlocke random types challenge ${n}`,
          authorName: author,
          country,
          category: "gameplay_challenges",
          publishedAt: "2026-12-05T00:00:00Z",
          metrics: { views: 1000 * n },
        },
        NOW.toISOString(),
      );
    const items = [mk(1, "A", "US"), mk(2, "B", "JP"), mk(3, "C", "US"), mk(1, "A", "US")];
    const outcome = await runScan(testEnv(), {
      trigger: "manual",
      now: clock,
      connectors: [fakeConnector("youtube", () => ok(items, { coverage: ["BR:gameplay_challenges"] }))],
    });
    if (!outcome.started) throw new Error("expected start");
    expect(outcome.run.status).toBe("success");
    expect(outcome.run.discoveriesNew).toBe(3);
    expect(outcome.run.trendsUpdated).toBe(1);

    const trend = await env.DB.prepare("SELECT stage, brazil_status, distinct_creators FROM trends").first<{ stage: string; brazil_status: string; distinct_creators: number }>();
    expect(trend).toEqual({ stage: "emerging", brazil_status: "underexplored", distinct_creators: 3 });
    const opp = await env.DB.prepare("SELECT score, coverage FROM opportunities").first<{ score: number | null; coverage: number }>();
    // growth (no history) and adaptation (manual) are missing → 70% coverage → score exists
    expect(opp?.coverage).toBeCloseTo(0.7);
    expect(opp?.score).toBeGreaterThan(0);
  });

  it("marks runs abandoned in 'running' as incomplete", async () => {
    await env.DB.prepare("INSERT INTO scan_runs (id, trigger, status, started_at) VALUES ('old', 'cron', 'running', '2026-12-09T00:00:00.000Z')").run();
    await runScan(testEnv(), { trigger: "manual", now: clock, connectors: [] });
    const row = await env.DB.prepare("SELECT status FROM scan_runs WHERE id = 'old'").first<{ status: string }>();
    expect(row?.status).toBe("incomplete");
  });

  it("analysis still runs over manual data when no connector is ready", async () => {
    const input = parseManualImport({ url: "https://example.com/solo", title: "Pokemon solo experiment", category: "creative_formats" }, NOW.toISOString());
    await upsertDiscoveries(env.DB, [input], NOW.toISOString());
    const outcome = await runScan(testEnv(), { trigger: "manual", now: clock, connectors: [] });
    if (!outcome.started) throw new Error("expected start");
    expect(outcome.run.status).toBe("no_sources");
    const t = await env.DB.prepare("SELECT stage FROM trends").first<{ stage: string }>();
    expect(t?.stage).toBe("individual");
  });
});

describe("connector registry", () => {
  it("defines independent connectors for every planned source, none fabricating data", async () => {
    const connectors = buildConnectors();
    expect(connectors.map((c) => c.id).sort()).toEqual(["github", "google_trends", "itch", "reddit", "tiktok", "youtube"]);
    for (const c of connectors.filter((c) => c.id !== "youtube")) {
      expect(["manual_only", "not_implemented"]).toContain(c.describe(testEnv()).state);
      await expect(c.collect({} as never)).rejects.toThrow(/not runnable/);
    }
  });
});
