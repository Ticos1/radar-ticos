import type { ConnectorState, SourceId } from "../../shared/domain";
import type { ScanLogger } from "../core/logger";
import type { DiscoveryInput } from "../discovery/types";
import type { AppEnv } from "../../worker/env";

export interface ConnectorDescription {
  state: ConnectorState;
  message: string;
  /** Manual steps a person must perform (account creation, keys, etc.). */
  setupSteps: string[];
}

export interface CollectContext {
  env: AppEnv;
  db: D1Database;
  now: Date;
  logger: ScanLogger;
  fetcher: typeof fetch;
  /** Hard ceiling for this connector's external requests in this step. */
  maxRequests: number;
  /**
   * Opaque, JSON-serializable position returned by the previous step of this
   * connector in the same scan (null on the first step). Persisted in D1, so an
   * interrupted scan resumes where it stopped.
   */
  cursor: unknown;
  /** Start of the scan run (UTC ISO): keeps per-run plans stable across steps. */
  runStartedAt: string;
}

export interface CollectResult {
  items: DiscoveryInput[];
  /** True when the connector stopped early (budget, limit) — scan becomes partial. */
  truncated: boolean;
  warnings: string[];
  /** market:category combinations that were actually searched (e.g. "BR:fan_games"). */
  coverage: string[];
  requestsMade: number;
  /** Cursor for the next step of this connector, or null when the connector is done for this run. */
  nextCursor: unknown;
  /**
   * External ids (of this connector's platform) whose stored API data must be
   * deleted, e.g. videos the provider no longer returns (deleted/private).
   */
  removeExternalIds?: string[];
}

/**
 * Contract every data source implements, so sources can be replaced
 * independently. Connectors never write discoveries themselves (only quota
 * accounting): they return normalized items and the scheduler persists them.
 * collect() performs ONE bounded step and returns `nextCursor` to continue, so the
 * work of a scan is split across invocations (Workers Free: 10 ms CPU each).
 */
export interface SourceConnector {
  readonly id: SourceId;
  readonly name: string;
  readonly mode: "api" | "feed" | "manual";
  describe(env: AppEnv): ConnectorDescription;
  /** Only connectors whose state is "ready" are executed by the scheduler. */
  collect(ctx: CollectContext): Promise<CollectResult>;
}

export class ConnectorNotRunnableError extends Error {
  constructor(id: SourceId, state: ConnectorState) {
    super(`Connector ${id} is not runnable (state: ${state})`);
    this.name = "ConnectorNotRunnableError";
  }
}

/**
 * Factory for sources whose integration is defined but not active: either there
 * is no appropriate public API (manual_only) or it is planned (not_implemented).
 * They never fabricate data — collect() refuses to run.
 */
export function plannedConnector(def: {
  id: SourceId;
  name: string;
  mode: "api" | "feed" | "manual";
  state: "manual_only" | "not_implemented";
  message: string;
  setupSteps: string[];
}): SourceConnector {
  return {
    id: def.id,
    name: def.name,
    mode: def.mode,
    describe: () => ({ state: def.state, message: def.message, setupSteps: def.setupSteps }),
    collect: async () => {
      throw new ConnectorNotRunnableError(def.id, def.state);
    },
  };
}
