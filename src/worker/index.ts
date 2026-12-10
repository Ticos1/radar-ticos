import { runScan } from "../modules/scheduler/scan";
import { handleApi } from "./api";
import type { AppEnv } from "./env";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env, ctx);
    // Static assets (SPA) are served by Workers Static Assets before reaching here;
    // this fallback covers local runs where the binding exists.
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },

  /** Cloudflare Cron Trigger: daily scan (see wrangler.jsonc "triggers"). */
  async scheduled(controller, env): Promise<void> {
    const outcome = await runScan(env, { trigger: "cron" });
    console.log(
      JSON.stringify({
        app: "radar-ticos",
        event: "scheduled",
        cron: controller.cron,
        outcome: outcome.started ? outcome.run.status : outcome.reason,
      }),
    );
  },
} satisfies ExportedHandler<AppEnv>;
