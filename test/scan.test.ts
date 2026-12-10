import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { parseManualImport } from "../src/modules/discovery/manual-import";
import { upsertDiscoveries } from "../src/modules/discovery/repository";
import { MAX_STEP_ATTEMPTS, STEP_LEASE_MS, acquireStepLease } from "../src/modules/scheduler/lock";
import { drainScan, enqueueScan, ensureDailyRun, getScanRun, runScanStep } from "../src/modules/scheduler/scan";
import type { CollectResult, SourceConnector } from "../src/modules/sources/connector";
import { buildConnectors } from "../src/modules/sources/registry";
import { testEnv, resetDb } from "./helpers";

beforeEach(resetDb);

const NOW = new Date("2026-12-10T09:00:00.000Z");
const clock = () => NOW;

function fakeConnector(id: SourceConnector["id"], behaviour: (cursor: unknown) => Promise<CollectResult>): SourceConnector {
  return { id, name: id, mode: "api", describe: () => ({ state: "ready", message: "", setupSteps: [] }), collect: (ctx) => behaviour(ctx.cursor) };
}
const ok = (items: CollectResult["items"] = [], extra: Partial<CollectResult> = {}): Promise<CollectResult> =>
  Promise.resolve({ items, truncated: false, warnings: [], coverage: [], requestsMade: 1, nextCursor: null, ...extra });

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

async function runToEnd(connectors: SourceConnector[] | undefined, extra: Record<string, unknown> = {}, e = testEnv()) {
  const { run, created } = await enqueueScan(env.DB, "manual", NOW);
  expect(created).toBe(true);
  const final = await drainScan(e, { now: clock, connectors, ...extra });
  expect(final?.id).toBe(run.id);
  return final!;
}

describe("scan queue and concurrency", () => {
  it("enqueue returns immediately with a queued run and blocks a second concurrent run", async () => {
    const first = await enqueueScan(env.DB, "manual", NOW);
    expect(first.created).toBe(true);
    expect(first.run.status).toBe("queued");
    expect(first.run.phase).toBe("retention");
    expect(first.run.stepCount).toBe(0);
    const second = await enqueueScan(env.DB, "cron", NOW);
    expect(second.created).toBe(false);
    expect(second.run.id).toBe(first.run.id);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM scan_runs").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("the database itself forbids two active runs (UNIQUE active_slot)", async () => {
    await enqueueScan(env.DB, "manual", NOW);
    await expect(
      env.DB.prepare("INSERT INTO scan_runs (id, trigger, status, phase, active_slot, started_at) VALUES ('x', 'manual', 'queued', 'retention', 1, ?1)")
        .bind(NOW.toISOString())
        .run(),
    ).rejects.toThrow(/UNIQUE/);
  });

  it("only one invocation holds the step lease; an expired lease can be taken over", async () => {
    const { run } = await enqueueScan(env.DB, "manual", NOW);
    expect(await acquireStepLease(env.DB, run.id, "a", NOW)).toBe(true);
    expect(await acquireStepLease(env.DB, run.id, "b", NOW)).toBe(false);
    const busy = await runScanStep(testEnv(), { now: clock, connectors: [] });
    expect(busy.kind).toBe("busy");
    expect(await acquireStepLease(env.DB, run.id, "b", new Date(NOW.getTime() + STEP_LEASE_MS + 1000))).toBe(true);
  });

  it("idle when there is no active run", async () => {
    expect((await runScanStep(testEnv(), { now: clock, connectors: [] })).kind).toBe("idle");
  });

  it("each step advances exactly one phase unit and persists state in D1", async () => {
    await enqueueScan(env.DB, "manual", NOW);
    const s1 = await runScanStep(testEnv(), { now: clock, connectors: [] });
    if (s1.kind !== "stepped") throw new Error("expected step");
    expect(s1.phase).toBe("retention");
    expect(s1.run.phase).toBe("collect");
    expect(s1.run.status).toBe("running");
    expect(s1.run.stepCount).toBe(1);
    expect(s1.run.lastStepMs).not.toBeNull();
    const s2 = await runScanStep(testEnv(), { now: clock, connectors: [] });
    if (s2.kind !== "stepped") throw new Error("expected step");
    expect(s2.run.phase).toBe("group");
  });

  it("daily cron run is enqueued once per UTC day, only after 09:00 UTC", async () => {
    expect(await ensureDailyRun(env.DB, new Date("2026-12-10T08:59:00Z"))).toBe(false);
    expect(await ensureDailyRun(env.DB, new Date("2026-12-10T09:00:00Z"))).toBe(true);
    await drainScan(testEnv(), { now: clock, connectors: [] });
    expect(await ensureDailyRun(env.DB, new Date("2026-12-10T15:00:00Z"))).toBe(false);
    expect(await ensureDailyRun(env.DB, new Date("2026-12-11T09:01:00Z"))).toBe(true);
  });
});

describe("resuming interrupted scans", () => {
  it("a step killed mid-way commits nothing and is retried after the lease expires, without duplicates", async () => {
    let calls = 0;
    const items = [mk(1, "A", "US"), mk(2, "B", "JP")];
    const flaky = fakeConnector("youtube", () => {
      calls++;
      if (calls === 1) return Promise.reject(new Error("simulated crash")); // thrown outside collect → handled as failure
      return ok(items);
    });
    // Simulate an invocation that died holding the lease after the retention step.
    const { run } = await enqueueScan(env.DB, "manual", NOW);
    await runScanStep(testEnv(), { now: clock, connectors: [flaky] }); // retention
    expect(await acquireStepLease(env.DB, run.id, "dead-invocation", NOW)).toBe(true);
    expect((await runScanStep(testEnv(), { now: clock, connectors: [flaky] })).kind).toBe("busy");
    const later = () => new Date(NOW.getTime() + STEP_LEASE_MS + 5000);
    const resumed = await runScanStep(testEnv(), { now: later, connectors: [flaky] });
    expect(resumed.kind).toBe("stepped");
    const final = await drainScan(testEnv(), { now: later, connectors: [flaky] });
    expect(final?.status).toBe("failed"); // first real attempt rejected → source failed, run continues to the end
    // A second full run re-imports the same items: no duplicates.
    await runToEnd([fakeConnector("youtube", () => ok(items))]);
    await runToEnd([fakeConnector("youtube", () => ok(items))]);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM discoveries").first<{ n: number }>();
    expect(n?.n).toBe(2);
  });

  it("multi-step connectors resume from their cursor", async () => {
    const seen: unknown[] = [];
    const paged = fakeConnector("youtube", (cursor) => {
      seen.push(cursor);
      const page = (cursor as { page: number } | null)?.page ?? 0;
      return ok([mk(page + 1, `author-${page}`, "US")], { nextCursor: page < 2 ? { page: page + 1 } : null });
    });
    const final = await runToEnd([paged]);
    expect(seen).toEqual([null, { page: 1 }, { page: 2 }]);
    expect(final.status).toBe("success");
    expect(final.discoveriesNew).toBe(3);
    expect(final.sourceResults).toHaveLength(1);
  });

  it("a step that keeps dying (e.g. CPU limit, error 1102) is skipped after the attempt limit", async () => {
    const { run } = await enqueueScan(env.DB, "manual", NOW);
    await runScanStep(testEnv(), { now: clock, connectors: [] }); // retention → collect
    let t = NOW.getTime();
    for (let i = 0; i < MAX_STEP_ATTEMPTS; i++) {
      t += STEP_LEASE_MS + 1000;
      expect(await acquireStepLease(env.DB, run.id, `killed-${i}`, new Date(t))).toBe(true); // invocation dies holding the lease
    }
    t += STEP_LEASE_MS + 1000;
    const never = fakeConnector("youtube", () => ok([mk(9, "Z", "US")]));
    const out = await runScanStep(testEnv(), { now: () => new Date(t), connectors: [never] });
    if (out.kind !== "stepped") throw new Error("expected step");
    const yt = out.run.sourceResults.find((r) => r.sourceId === "youtube");
    expect(yt?.status).toBe("failed");
    expect(yt?.message).toMatch(/1102/);
    const final = await drainScan(testEnv(), { now: () => new Date(t), connectors: [never] });
    expect(final?.status).toBe("failed");
    expect(final?.phase).toBe("done");
  });

  it("marks runs abandoned for hours as incomplete and frees the slot", async () => {
    const { run } = await enqueueScan(env.DB, "manual", new Date("2026-12-09T00:00:00.000Z"));
    const fresh = await enqueueScan(env.DB, "manual", NOW);
    expect(fresh.created).toBe(true);
    const old = await getScanRun(env.DB, run.id);
    expect(old?.status).toBe("incomplete");
  });
});

describe("scan results", () => {
  it("is never 'success' without credentials: real registry → no_sources", async () => {
    const run = await runToEnd(undefined, {}, testEnv({ YOUTUBE_API_KEY: undefined }));
    expect(run.status).toBe("no_sources");
    expect(run.sourcesAttempted).toBe(0);
    expect(run.sourceResults.every((r) => r.status === "skipped")).toBe(true);
    const row = await env.DB.prepare("SELECT status, active_slot FROM scan_runs WHERE id = ?1").bind(run.id).first<{ status: string; active_slot: number | null }>();
    expect(row).toEqual({ status: "no_sources", active_slot: null });
  });

  it("YouTube with key but YOUTUBE_ENABLED != true is skipped (kept off until production measurement)", async () => {
    const run = await runToEnd(undefined, {}, testEnv({ YOUTUBE_API_KEY: "k", YOUTUBE_ENABLED: "false" }));
    expect(run.status).toBe("no_sources");
    expect(run.sourceResults.find((r) => r.sourceId === "youtube")?.message).toMatch(/disabled/);
  });

  it("is 'failed' when every attempted source fails", async () => {
    const run = await runToEnd([fakeConnector("youtube", () => Promise.reject(new Error("down"))), fakeConnector("reddit", () => Promise.reject(new Error("x")))]);
    expect(run.status).toBe("failed");
    expect(run.sourcesFailed).toBe(2);
  });

  it("is 'partial' when some sources fail, and enforces timeouts", async () => {
    const run = await runToEnd([fakeConnector("youtube", () => ok()), fakeConnector("reddit", () => new Promise(() => {}))], { connectorTimeoutMs: 50 });
    expect(run.status).toBe("partial");
    expect(run.sourceResults.find((r) => r.sourceId === "reddit")?.message).toMatch(/tempo limite/);
  });

  it("collects, deduplicates, groups, scores and records a successful run", async () => {
    const items = [mk(1, "A", "US"), mk(2, "B", "JP"), mk(3, "C", "US"), mk(1, "A", "US")];
    const run = await runToEnd([fakeConnector("youtube", () => ok(items, { coverage: ["BR:gameplay_challenges"] }))]);
    expect(run.status).toBe("success");
    expect(run.discoveriesNew).toBe(3);
    expect(run.trendsUpdated).toBe(1);

    const trend = await env.DB.prepare("SELECT stage, brazil_status, distinct_creators FROM trends").first<{ stage: string; brazil_status: string; distinct_creators: number }>();
    expect(trend).toEqual({ stage: "emerging", brazil_status: "underexplored", distinct_creators: 3 });
    const opp = await env.DB.prepare("SELECT score, coverage FROM opportunities").first<{ score: number | null; coverage: number }>();
    // growth (single snapshot) and adaptation (manual) are missing → 70% coverage → score exists
    expect(opp?.coverage).toBeCloseTo(0.7);
    expect(opp?.score).toBeGreaterThan(0);
  });

  it("analysis still runs over manual data when no connector is ready", async () => {
    const input = parseManualImport({ url: "https://example.com/solo", title: "Pokemon solo experiment", category: "creative_formats" }, NOW.toISOString());
    await upsertDiscoveries(env.DB, [input], NOW.toISOString());
    const run = await runToEnd([]);
    expect(run.status).toBe("no_sources");
    const t = await env.DB.prepare("SELECT stage FROM trends").first<{ stage: string }>();
    expect(t?.stage).toBe("individual");
  });

  it("analysis is processed in bounded pages (many items need several group steps)", async () => {
    const many = Array.from({ length: 120 }, (_, i) =>
      parseManualImport({ url: `https://example.com/m/${i}`, title: `Pokemon item ${i} unique${i}word`, category: "creative_formats" }, NOW.toISOString()),
    );
    await upsertDiscoveries(env.DB, many, NOW.toISOString());
    const run = await runToEnd([]);
    expect(run.stepCount).toBeGreaterThan(5);
    const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM discoveries WHERE trend_id IS NULL").first<{ n: number }>();
    expect(pending?.n).toBe(0);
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
