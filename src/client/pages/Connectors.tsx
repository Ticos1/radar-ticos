import type { ConnectorStatusDto } from "../../shared/api";
import { ConnectorStateBadge, ErrorNote, Panel } from "../components/ui";
import { relative } from "../format";
import { useApi } from "../useApi";

export function Connectors() {
  const { data, error } = useApi<ConnectorStatusDto[]>("/api/connectors");
  return (
    <div>
      <h1 className="font-display text-3xl font-semibold">Conectores</h1>
      <p className="mt-2 max-w-prose text-nevoa">
        Apenas APIs oficiais, feeds públicos permitidos e importação manual. Nenhuma fonte aparece como ativa sem estar realmente configurada.
      </p>
      {error && <ErrorNote message={error} />}
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        {data?.map((c) => (
          <Panel key={c.id} title={c.name} action={<ConnectorStateBadge state={c.state} />}>
            <p className="text-sm text-nevoa">{c.message}</p>
            {c.usage?.map((u) => (
              <div key={u.operation} className="mt-3 text-sm">
                <div className="flex justify-between">
                  <span>{u.operation} hoje (UTC)</span>
                  <span className="font-display tabular-nums">
                    {u.usedToday} / {u.dailyLimit}
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-linha">
                  <div
                    className={`h-1.5 rounded-full ${u.usedToday >= u.dailyLimit ? "bg-alerta" : u.usedToday >= u.dailyLimit * 0.8 ? "bg-demo" : "bg-ciano"}`}
                    style={{ width: `${Math.min(100, (u.usedToday / Math.max(1, u.dailyLimit)) * 100)}%` }}
                  />
                </div>
                {u.usedToday >= u.dailyLimit * 0.8 && <p className="mt-1 text-xs text-demo">Atenção: orçamento diário quase ou totalmente usado.</p>}
              </div>
            ))}
            {c.setupSteps.length > 0 && (
              <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
                {c.setupSteps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            )}
            <p className="mt-3 text-xs text-nevoa">
              Última execução {relative(c.lastRunAt)}. Último sucesso {relative(c.lastSuccessAt)}.
            </p>
            {c.lastError && <p className="mt-1 text-xs text-alerta">{c.lastError}</p>}
          </Panel>
        ))}
      </div>
    </div>
  );
}
