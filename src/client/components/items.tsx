import { useState } from "react";
import type { DiscoveryDto, OpportunityDto, TrendDto } from "../../shared/api";
import { BRAZIL_STATUS_LABELS } from "../../shared/domain";
import { categoryLabel, date, marketFlag, metric, PLATFORM_LABELS, relative, safeHref } from "../format";
import { BrazilBadge, DemoBadge, ScoreDial, StageBadge } from "./ui";

export function DiscoveryRow({ d, detailed = false }: { d: DiscoveryDto; detailed?: boolean }) {
  return (
    <li className="border-b border-linha/70 py-3 last:border-0">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-lg" title={d.country ?? "País não identificado"} aria-hidden>
          {marketFlag(d.country)}
        </span>
        <div className="min-w-0 flex-1">
          <a href={safeHref(d.url)} target="_blank" rel="noreferrer noopener" className="font-bold leading-snug text-texto hover:text-ciano">
            {d.title}
          </a>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-nevoa">
            {d.isDemo && <DemoBadge />}
            {d.dataPolicy && (
              <span
                className="rounded border border-linha px-1.5 py-0.5 text-[11px] uppercase tracking-wide"
                title={`Dado original da YouTube Data API, exibido como recebido. Não entra na pontuação nem nas tendências do Radar Ticos. Atualizado ${d.apiRefreshedAt ? relative(d.apiRefreshedAt) : "—"}; excluído automaticamente se não for atualizado em 30 dias.`}
              >
                Dado original do YouTube
              </span>
            )}
            <span>{PLATFORM_LABELS[d.platform] ?? d.platform}</span>
            <span>{categoryLabel(d.category)}</span>
            {d.authorName && <span>{d.authorName}</span>}
            <span title="Data de publicação">Publicado {date(d.publishedAt)}</span>
            <span title={d.discoveredAt}>Encontrado {relative(d.discoveredAt)}</span>
          </p>
          {d.metrics ? (
            <p className="mt-1 text-xs text-nevoa">
              <span className="text-texto">{metric(d.metrics.views)}</span> visualizações, {metric(d.metrics.likes)} curtidas, {metric(d.metrics.comments)} comentários
              <span className="ml-1">(medido {relative(d.dataPolicy ? (d.apiRefreshedAt ?? d.metricsUpdatedAt) : d.metricsUpdatedAt)}{d.dataPolicy ? ", fonte: YouTube" : ""})</span>
            </p>
          ) : (
            <p className="mt-1 text-xs italic text-nevoa">Métricas indisponíveis</p>
          )}
          {detailed && (
            <details className="mt-2 text-xs text-nevoa">
              <summary className="cursor-pointer hover:text-texto">Evidências e origem (confiança {d.confidence === "high" ? "alta" : d.confidence === "medium" ? "média" : "baixa"})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {d.evidence.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
                <li>Idioma: {d.language ?? "não identificado"}</li>
                <li>Licença: {d.licenseInfo ?? "não identificada"}</li>
                {d.description && <li className="whitespace-pre-line">Descrição original: {d.description.slice(0, 400)}</li>}
              </ul>
            </details>
          )}
        </div>
      </div>
    </li>
  );
}

export function TrendRow({ t }: { t: TrendDto }) {
  return (
    <li className="border-b border-linha/70 py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        <StageBadge stage={t.stage} />
        {t.isDemo && <DemoBadge />}
      </div>
      <p className="mt-1.5 font-bold leading-snug">{t.label}</p>
      <p className="mt-1 text-xs text-nevoa">
        {t.discoveryCount} conteúdos de {t.distinctCreators} criadores em {t.countries.map((c) => marketFlag(c)).join(" ") || "países não identificados"}
      </p>
      <div className="mt-1">
        <BrazilBadge status={t.brazilStatus} />
      </div>
      {t.stageReason && <p className="mt-1 text-xs text-nevoa">{t.stageReason}</p>}
    </li>
  );
}

export function OpportunityRow({ o, onAction }: { o: OpportunityDto & { summary?: string | null }; onAction?: (id: string, status: OpportunityDto["status"]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-linha/70 py-3 last:border-0">
      <div className="flex items-start gap-3">
        <ScoreDial score={o.score} />
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-snug">{o.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {o.stage && <StageBadge stage={o.stage} />}
            {o.isDemo && <DemoBadge />}
            <span className="text-xs text-nevoa" title={BRAZIL_STATUS_LABELS[o.brazilStatus]}>
              <BrazilBadge status={o.brazilStatus} />
            </span>
          </div>
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-2 text-xs text-ultra hover:text-ciano">
            {open ? "Ocultar explicação" : "Por que esta nota?"}
          </button>
          {open && (
            <div className="mt-2 space-y-2 text-xs">
              {o.summary && <p className="text-nevoa">{o.summary}</p>}
              <table className="w-full text-left">
                <thead className="text-nevoa">
                  <tr>
                    <th className="py-1 pr-3 font-normal">Fator</th>
                    <th className="py-1 pr-3 font-normal">Peso</th>
                    <th className="py-1 pr-3 font-normal">Valor</th>
                    <th className="py-1 pr-3 font-normal">Pontos</th>
                  </tr>
                </thead>
                <tbody>
                  {o.factors.map((f) => (
                    <tr key={f.key} className="border-t border-linha/60 align-top">
                      <td className="py-1.5 pr-2">
                        {f.label}
                        <span className="block text-nevoa">{f.reason}</span>
                      </td>
                      <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{Math.round(f.weight * 100)}%</td>
                      <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{f.value === null ? "sem dados" : f.value.toFixed(2)}</td>
                      <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{f.contribution === null ? "—" : f.contribution.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-nevoa">Calculado em {date(o.computedAt)}.</p>
            </div>
          )}
          {onAction && (
            <div className="mt-2 flex gap-3 text-xs">
              <button type="button" className="text-ciano hover:underline" onClick={() => onAction(o.id, "saved")}>
                Salvar ideia
              </button>
              <button type="button" className="text-nevoa hover:text-alerta" onClick={() => onAction(o.id, "discarded")}>
                Descartar
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
