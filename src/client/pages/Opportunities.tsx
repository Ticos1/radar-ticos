import { useState } from "react";
import type { OpportunityDto, TrendDto } from "../../shared/api";
import { api } from "../api";
import { OpportunityRow, TrendRow } from "../components/items";
import { Empty, ErrorNote, Panel } from "../components/ui";
import { useApi } from "../useApi";

export function Opportunities({ demo }: { demo: boolean }) {
  const suffix = demo ? "&demo=1" : "";
  const opps = useApi<OpportunityDto[]>(`/api/opportunities?limit=100${suffix}`);
  const trends = useApi<TrendDto[]>(`/api/trends?limit=100${suffix}`);
  const [notice, setNotice] = useState<string | null>(null);

  async function act(id: string, status: OpportunityDto["status"]) {
    setNotice(null);
    try {
      if (status === "saved") {
        const o = opps.data?.find((x) => x.id === id);
        await api("/api/saved-ideas", { method: "POST", body: JSON.stringify({ opportunityId: id, title: o?.title ?? "Ideia" }) });
        setNotice("Ideia salva.");
      } else {
        await api(`/api/opportunities/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
        setNotice("Oportunidade descartada.");
      }
      await opps.reload();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="lg:col-span-12">
        <h1 className="font-display text-3xl font-semibold">Oportunidades</h1>
        <p className="mt-2 max-w-prose text-nevoa">
          Pontuação de 0 a 100 por formato, com cada fator explicado. Sem dados suficientes, nenhuma nota é atribuída. Pesos configuráveis em Ajustes.
        </p>
        {notice && <p className="mt-2 text-sm text-ciano" role="status">{notice}</p>}
      </div>
      <Panel title="Ranking" className="lg:col-span-7">
        {opps.error && <ErrorNote message={opps.error} />}
        {opps.data && opps.data.length === 0 && <Empty>Nenhuma oportunidade calculada ainda. Elas são geradas a cada pesquisa a partir das descobertas.</Empty>}
        {opps.data && opps.data.length > 0 && (
          <ul>
            {opps.data.map((o) => (
              <OpportunityRow key={o.id} o={o} onAction={act} />
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Formatos e tendências" className="lg:col-span-5">
        {trends.error && <ErrorNote message={trends.error} />}
        {trends.data && trends.data.length === 0 && <Empty>Nenhum grupo de conteúdos ainda.</Empty>}
        {trends.data && trends.data.length > 0 && (
          <ul>
            {trends.data.map((t) => (
              <TrendRow key={t.id} t={t} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
