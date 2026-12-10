import type { DashboardDto, DiscoveryDto } from "../../shared/api";
import { Bars } from "../components/Bars";
import { DiscoveryRow, OpportunityRow, TrendRow } from "../components/items";
import { Radar } from "../components/Radar";
import { ConnectorStateBadge, Empty, ErrorNote, Panel } from "../components/ui";
import { categoryLabel, dateTime, marketLabel, relative } from "../format";
import { useApi } from "../useApi";

const SCAN_STATUS: Record<string, { label: string; tone: string }> = {
  queued: { label: "Na fila", tone: "text-ciano" },
  running: { label: "Em execução", tone: "text-ciano" },
  success: { label: "Concluída", tone: "text-ciano" },
  partial: { label: "Parcial", tone: "text-demo" },
  failed: { label: "Falhou", tone: "text-alerta" },
  no_sources: { label: "Sem fontes automáticas", tone: "text-demo" },
  incomplete: { label: "Incompleta", tone: "text-alerta" },
};

export const PHASE_LABELS: Record<string, string> = {
  retention: "limpeza de retenção",
  collect: "coleta",
  group: "agrupamento",
  trends: "recálculo de grupos",
  score: "pontuação",
  finalize: "finalização",
  done: "concluída",
};

export function Dashboard({ demo }: { demo: boolean }) {
  const { data, error, loading } = useApi<DashboardDto>(`/api/dashboard${demo ? "?demo=1" : ""}`);
  const radar = useApi<DiscoveryDto[]>(`/api/discoveries?limit=120&independent=1${demo ? "&demo=1" : ""}`);
  if (error) return <ErrorNote message={`Não foi possível carregar o painel: ${error}`} />;
  if (!data) return <p className="text-nevoa">{loading ? "Carregando sinais…" : ""}</p>;

  const scan = data.lastScan;
  const status = scan ? SCAN_STATUS[scan.status] : null;
  const isEmpty = data.totals.discoveries === 0;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <section className="lg:col-span-5" aria-labelledby="radar-title">
        <h1 id="radar-title" className="font-display text-3xl font-semibold leading-tight sm:text-4xl">
          O que está surgindo lá fora
        </h1>
        <p className="mt-2 max-w-prose text-nevoa">
          {isEmpty
            ? "Nenhuma descoberta registrada ainda. Importe um link ou configure o YouTube para começar a pesquisa diária."
            : `${data.totals.independentDiscoveries} descobertas analisáveis, ${data.totals.trends} formatos em observação e ${data.totals.opportunities} oportunidades pontuadas.${data.totals.youtubeOriginal ? ` Mais ${data.totals.youtubeOriginal} itens exibidos como dado original do YouTube (fora da análise).` : ""}`}
        </p>
        <div className="mt-4">
          <Radar discoveries={radar.data ?? []} />
        </div>
        {isEmpty && (
          <div className="mt-4 flex flex-wrap gap-3">
            <a href="#/importar" className="rounded bg-ultra-forte px-3.5 py-2 text-sm font-bold text-white hover:bg-ultra">
              Importar um link
            </a>
            <a href="#/conectores" className="rounded border border-linha px-3.5 py-2 text-sm font-bold hover:border-ultra hover:text-ultra">
              Configurar conectores
            </a>
          </div>
        )}
      </section>

      <div className="grid content-start gap-5 lg:col-span-7">
        <Panel title="Última pesquisa" action={<a href="#/pesquisas" className="text-sm text-ultra hover:text-ciano">Histórico</a>}>
          {data.activeScan && (
            <p className="mb-2 text-sm text-ciano" role="status">
              Pesquisa em andamento: etapa “{PHASE_LABELS[data.activeScan.phase] ?? data.activeScan.phase}”, {data.activeScan.stepCount} etapas concluídas.{" "}
              <a href="#/pesquisas" className="underline">Acompanhar</a>
            </p>
          )}
          {scan && status ? (
            <div className="text-sm">
              <p>
                <span className={`font-bold ${status.tone}`}>{status.label}</span>{" "}
                <span className="text-nevoa">
                  {relative(scan.startedAt)} ({dateTime(scan.startedAt)}, {scan.trigger === "cron" ? "automática" : "manual"})
                </span>
              </p>
              <p className="mt-1 text-nevoa">
                {scan.sourcesSucceeded} de {scan.sourcesAttempted} fontes com sucesso. {scan.discoveriesNew} novas descobertas, {scan.metricsSnapshots} medições.
              </p>
              {scan.error && <p className="mt-1 text-demo">{scan.error}</p>}
            </div>
          ) : (
            <Empty>Nenhuma pesquisa executada ainda. A rotina diária roda às 06:00 (Brasília) depois da implantação.</Empty>
          )}
        </Panel>

        <Panel title="Estado dos conectores" action={<a href="#/conectores" className="text-sm text-ultra hover:text-ciano">Detalhes</a>}>
          <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {data.connectors.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 text-sm">
                <span>{c.name}</span>
                <ConnectorStateBadge state={c.state} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Oportunidades para o Brasil" className="lg:col-span-7" action={<a href="#/oportunidades" className="text-sm text-ultra hover:text-ciano">Ver todas</a>}>
        {data.opportunities.length ? (
          <ul>
            {data.opportunities.map((o) => (
              <OpportunityRow key={o.id} o={o} />
            ))}
          </ul>
        ) : (
          <Empty>
            Nenhuma oportunidade pouco explorada ou emergente no Brasil com os dados atuais. Elas aparecem quando há evidências internacionais e o mercado brasileiro foi pesquisado.
          </Empty>
        )}
      </Panel>

      <Panel title="Tendências em destaque" className="lg:col-span-5">
        {data.featuredTrends.length ? (
          <ul>
            {data.featuredTrends.map((t) => (
              <TrendRow key={t.id} t={t} />
            ))}
          </ul>
        ) : (
          <Empty>Nenhum formato recorrente ainda. Um conteúdo isolado não é tratado como tendência: são necessários ao menos 2 criadores diferentes.</Empty>
        )}
      </Panel>

      <Panel title="Descobertas recentes" className="lg:col-span-12" action={<a href="#/descobertas" className="text-sm text-ultra hover:text-ciano">Ver todas</a>}>
        {data.recentDiscoveries.length ? (
          <ul className="grid gap-x-8 md:grid-cols-2">
            {data.recentDiscoveries.map((d) => (
              <DiscoveryRow key={d.id} d={d} />
            ))}
          </ul>
        ) : (
          <Empty>Nada por aqui ainda.</Empty>
        )}
      </Panel>

      <Panel title="Por país" className="lg:col-span-5">
        <Bars entries={data.byCountry} label={marketLabel} emptyText="Sem descobertas para distribuir." />
      </Panel>
      <Panel title="Por categoria" className="lg:col-span-7">
        <Bars entries={data.byCategory} label={categoryLabel} emptyText="Sem descobertas para distribuir." />
      </Panel>
    </div>
  );
}
