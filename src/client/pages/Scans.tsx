import { useState } from "react";
import type { ScanRunDto } from "../../shared/api";
import { api } from "../api";
import { Button, Empty, ErrorNote, Panel } from "../components/ui";
import { dateTime } from "../format";
import { useApi } from "../useApi";

const LABELS: Record<string, string> = {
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

  async function run() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<ScanRunDto>("/api/scans", { method: "POST" });
      setMsg(`Pesquisa finalizada: ${LABELS[r.status] ?? r.status}.`);
      await reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold">Pesquisas</h1>
          <p className="mt-2 max-w-prose text-nevoa">Rotina automática diária às 06:00 (Brasília). Uma pesquisa em que todas as fontes falham nunca é marcada como concluída.</p>
        </div>
        <Button onClick={run} disabled={busy}>
          {busy ? "Pesquisando…" : "Executar pesquisa agora"}
        </Button>
      </div>
      {msg && <p className="mt-3 text-sm text-ciano" role="status">{msg}</p>}
      {error && <ErrorNote message={error} />}
      <div className="mt-5 space-y-4">
        {data && data.length === 0 && <Empty>Nenhuma pesquisa registrada.</Empty>}
        {data?.map((r) => (
          <Panel key={r.id} title={`${LABELS[r.status] ?? r.status}, ${dateTime(r.startedAt)}`} action={<span className="text-xs text-nevoa">{r.trigger === "cron" ? "Automática" : "Manual"}</span>}>
            <p className="text-sm text-nevoa">
              Fontes: {r.sourcesSucceeded} ok, {r.sourcesFailed} com falha, de {r.sourcesAttempted} tentadas. {r.discoveriesNew} novas, {r.discoveriesUpdated} atualizadas, {r.metricsSnapshots} medições, {r.opportunitiesScored} oportunidades pontuadas.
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
