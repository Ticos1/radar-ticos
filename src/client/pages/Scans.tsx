import { useCallback, useEffect, useRef, useState } from "react";
import type { EnqueueScanResponse, ScanRunDto } from "../../shared/api";
import { api, ApiRequestError } from "../api";
import { Button, Empty, ErrorNote, Panel } from "../components/ui";
import { dateTime } from "../format";
import { useApi } from "../useApi";
import { PHASE_LABELS } from "./Dashboard";

const ADVANCE_INTERVAL_MS = 3000;

const LABELS: Record<string, string> = {
  queued: "Na fila",
  running: "Em execução",
  success: "Concluída",
  partial: "Parcial",
  failed: "Falhou",
  no_sources: "Sem fontes automáticas",
  incomplete: "Incompleta",
};

export function Scans() {
  const { data, error, reload } = useApi<ScanRunDto[]>("/api/scans?limit=30");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = data?.find((r) => r.status === "queued" || r.status === "running") ?? null;

  // While a run is active and this page is open, advance it one step at a time.
  // The server state (D1) is the source of truth; the cron tick keeps going if the page closes.
  const tick = useCallback(async () => {
    try {
      const out = await api<{ kind: string; run: ScanRunDto | null }>("/api/scans/advance", { method: "POST" });
      await reload();
      if (!out.run || (out.run.status !== "queued" && out.run.status !== "running")) {
        setFollowing(false);
        if (out.run) setMsg(`Pesquisa finalizada: ${LABELS[out.run.status] ?? out.run.status}.`);
        return;
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      if (e instanceof ApiRequestError && (e.status === 401 || e.status === 503)) {
        setFollowing(false);
        return;
      }
    }
    timer.current = setTimeout(() => void tick(), ADVANCE_INTERVAL_MS);
  }, [reload]);

  useEffect(() => {
    if (active && !following) setFollowing(true);
  }, [active, following]);
  useEffect(() => {
    if (!following) return;
    timer.current = setTimeout(() => void tick(), ADVANCE_INTERVAL_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [following, tick]);

  async function run() {
    setBusy(true);
    setMsg(null);
    try {
      await api<EnqueueScanResponse>("/api/scans", { method: "POST" });
      setMsg("Pesquisa enfileirada. Ela avança em etapas pequenas; você pode fechar esta página.");
      await reload();
      setFollowing(true);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      if (e instanceof ApiRequestError && e.status === 409) {
        await reload();
        setFollowing(true);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold">Pesquisas</h1>
          <p className="mt-2 max-w-prose text-nevoa">Rotina automática diária a partir das 06:00 (Brasília), executada em etapas pequenas a cada minuto. Uma pesquisa em que todas as fontes falham nunca é marcada como concluída.</p>
        </div>
        <Button onClick={run} disabled={busy || !!active}>
          {busy ? "Enfileirando…" : active ? "Pesquisa em andamento" : "Executar pesquisa agora"}
        </Button>
      </div>
      {msg && <p className="mt-3 text-sm text-ciano" role="status">{msg}</p>}
      {error && <ErrorNote message={error} />}
      <div className="mt-5 space-y-4">
        {data && data.length === 0 && <Empty>Nenhuma pesquisa registrada.</Empty>}
        {data?.map((r) => (
          <Panel key={r.id} title={`${LABELS[r.status] ?? r.status}, ${dateTime(r.startedAt)}`} action={<span className="text-xs text-nevoa">{r.trigger === "cron" ? "Automática" : "Manual"}</span>}>
            {(r.status === "queued" || r.status === "running") && (
              <p className="mb-1 text-sm text-ciano" role="status">
                Etapa atual: {PHASE_LABELS[r.phase] ?? r.phase}. {r.stepCount} etapas concluídas{r.heartbeatAt ? `, última ${dateTime(r.heartbeatAt)}` : ""}.
              </p>
            )}
            <p className="text-sm text-nevoa">
              Fontes: {r.sourcesSucceeded} ok, {r.sourcesFailed} com falha, de {r.sourcesAttempted} tentadas. {r.discoveriesNew} novas, {r.discoveriesUpdated} atualizadas, {r.metricsSnapshots} medições, {r.opportunitiesScored} oportunidades pontuadas.
              {r.retentionDeleted > 0 && ` ${r.retentionDeleted} registros do YouTube excluídos pela regra de 30 dias.`}
              {r.lastStepMs !== null && ` Última etapa: ${r.lastStepMs} ms (tempo de relógio).`}
            </p>
            {r.error && <p className="mt-1 text-sm text-demo">{r.error}</p>}
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-ultra">Fontes e log</summary>
              <ul className="mt-2 space-y-1">
                {r.sourceResults.map((s) => (
                  <li key={s.sourceId}>
                    <strong>{s.sourceId}</strong>: {s.status}. {s.message}
                  </li>
                ))}
              </ul>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-noite/70 p-2 text-nevoa">
                {r.log.map((l) => `${l.at} ${l.level}${l.source ? ` [${l.source}]` : ""} ${l.msg}`).join("\n")}
              </pre>
            </details>
          </Panel>
        ))}
      </div>
    </div>
  );
}
