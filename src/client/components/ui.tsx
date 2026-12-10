import type { ReactNode } from "react";
import { BRAZIL_STATUS_LABELS, TREND_STAGE_LABELS, type BrazilStatus, type ConnectorState, type TrendStage } from "../../shared/domain";

export function Panel({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`hud p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <header className="mb-3 flex items-baseline justify-between gap-3">
          {title && <h2 className="font-display text-lg font-semibold text-texto">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded border border-dashed border-linha px-4 py-6 text-sm text-nevoa">{children}</div>;
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded border border-alerta/50 bg-alerta/10 px-3 py-2 text-sm text-alerta">
      {message}
    </p>
  );
}

export function DemoBadge() {
  return (
    <span className="rounded-sm bg-demo px-1.5 py-0.5 text-xs font-bold text-noite" title="Dado de demonstração — não é real">
      Demonstração
    </span>
  );
}

const STAGE_STYLES: Record<TrendStage, string> = {
  individual: "border-linha text-nevoa",
  recurring_format: "border-ultra/60 text-ultra",
  emerging: "border-ciano/70 text-ciano",
  consolidated: "border-ciano bg-ciano/15 text-ciano",
};
export function StageBadge({ stage }: { stage: TrendStage }) {
  return <span className={`rounded-sm border px-1.5 py-0.5 text-xs ${STAGE_STYLES[stage]}`}>{TREND_STAGE_LABELS[stage]}</span>;
}

const BR_STYLES: Record<BrazilStatus, string> = {
  underexplored: "text-ciano",
  emerging_br: "text-ultra",
  explored: "text-nevoa",
  insufficient_data: "text-nevoa italic",
};
export function BrazilBadge({ status }: { status: BrazilStatus }) {
  return <span className={`text-xs ${BR_STYLES[status]}`}>🇧🇷 {BRAZIL_STATUS_LABELS[status]}</span>;
}

const STATE_LABELS: Record<ConnectorState, { label: string; dot: string }> = {
  ready: { label: "Ativo", dot: "bg-ciano" },
  needs_credentials: { label: "Falta credencial", dot: "bg-demo" },
  manual_only: { label: "Somente manual", dot: "bg-ultra" },
  not_implemented: { label: "Planejado", dot: "bg-nevoa/50" },
  disabled: { label: "Desativado", dot: "bg-alerta" },
};
export function ConnectorStateBadge({ state }: { state: ConnectorState }) {
  const s = STATE_LABELS[state];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-nevoa">
      <span className={`h-2 w-2 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function ScoreDial({ score }: { score: number | null }) {
  if (score === null) {
    return (
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-dashed border-linha text-center text-[10px] leading-tight text-nevoa" title="Dados insuficientes para pontuar">
        sem
        <br />
        dados
      </div>
    );
  }
  const deg = (score / 100) * 360;
  return (
    <div
      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full"
      style={{ background: `conic-gradient(var(--color-ciano) ${deg}deg, var(--color-linha) ${deg}deg)` }}
      aria-label={`Pontuação ${score} de 100`}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-painel font-display text-lg font-semibold">{score}</div>
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" }) {
  const base = "inline-flex items-center justify-center gap-2 rounded px-3.5 py-2 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
  const styles =
    variant === "primary" ? "bg-ultra-forte text-white hover:bg-ultra" : "border border-linha text-texto hover:border-ultra hover:text-ultra";
  return (
    <button {...props} className={`${base} ${styles} ${props.className ?? ""}`}>
      {children}
    </button>
  );
}
