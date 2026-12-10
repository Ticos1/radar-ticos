import { errorMessage } from "../modules/core/errors";
import { ensureDailyRun, runScanStep } from "../modules/scheduler/scan";
import { withSecurityHeaders } from "../shared/security-headers";
import { handleApi } from "./api";
import type { AppEnv } from "./env";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env, ctx);
    // Static assets (SPA) are served by Workers Static Assets before reaching here,
    // with headers from dist/client/_headers; this fallback covers other paths.
    if (env.ASSETS) return withSecurityHeaders(await env.ASSETS.fetch(request));
    return withSecurityHeaders(new Response("Not found", { status: 404 }));
  },

  /**
   * Cron Trigger, every minute (see wrangler.jsonc "triggers"):
   *  - enqueues the daily scan once per UTC day after 09:00 UTC;
   *  - executes at most ONE small step of the active scan.
   * When idle it costs two small D1 reads.
   */
  async scheduled(controller, env): Promise<void> {
    const now = new Date(controller.scheduledTime);
    try {
      const enqueued = await ensureDailyRun(env.DB, now);
      const out = await runScanStep(env);
      if (enqueued || out.kind !== "idle") {
        console.log(
          JSON.stringify({
            app: "radar-ticos",
            event: "scheduled",
            cron: controller.cron,
            enqueued,
            step: out.kind,
            ...(out.kind === "stepped" ? { phase: out.phase, wallMs: out.durationMs, status: out.run.status } : {}),
          }),
        );
      }
    } catch (err) {
      console.error(JSON.stringify({ app: "radar-ticos", event: "scheduled_failed", msg: errorMessage(err) }));
      throw err;
    }
  },
} satisfies ExportedHandler<AppEnv>;
