import type { DiscoveryDto } from "../../shared/api";
import { MARKETS } from "../../shared/domain";
import { safeHref } from "../format";

const SIZE = 340;
const C = SIZE / 2;
const R = C - 34;
const WINDOW_DAYS = 30;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

/**
 * Radar scope: each market is a sector; distance from the centre is the age of
 * the content (centre = today, edge = 30 days). Only real stored discoveries are
 * plotted; items without a country are counted below the scope, not placed.
 */
export function Radar({ discoveries }: { discoveries: DiscoveryDto[] }) {
  const sector = 360 / MARKETS.length;
  const now = Date.now();
  // Independent evidence only: YouTube API Data is never plotted in Radar Ticos' own views.
  const placed = discoveries.filter((d) => d.country && d.analysisAllowed);
  const unplaced = discoveries.length - placed.length;

  const point = (angleDeg: number, r: number) => {
    const a = ((angleDeg - 90) * Math.PI) / 180;
    return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
  };

  return (
    <figure className="flex flex-col items-center">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="w-full max-w-[340px]" role="img" aria-label={`Radar com ${placed.length} descobertas posicionadas por país e idade`}>
        <defs>
          <radialGradient id="scope" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#2a1f6e" />
            <stop offset="100%" stopColor="#120e2a" />
          </radialGradient>
          <linearGradient id="sweep" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#3fe3ee" stopOpacity="0" />
            <stop offset="100%" stopColor="#3fe3ee" stopOpacity="0.35" />
          </linearGradient>
        </defs>
        <circle cx={C} cy={C} r={R} fill="url(#scope)" stroke="#2d2660" />
        {[0.25, 0.5, 0.75].map((f) => (
          <circle key={f} cx={C} cy={C} r={R * f} fill="none" stroke="#2d2660" strokeDasharray="2 4" />
        ))}
        {MARKETS.map((m, i) => {
          const [x, y] = point(i * sector, R);
          const [lx, ly] = point(i * sector + sector / 2, R + 18);
          return (
            <g key={m.country}>
              <line x1={C} y1={C} x2={x} y2={y} stroke="#2d2660" />
              <text x={lx} y={ly} textAnchor="middle" dominantBaseline="middle" className="fill-nevoa font-display text-[11px]">
                {m.flag} {m.country}
              </text>
            </g>
          );
        })}
        <g className="radar-sweep">
          <path d={`M ${C} ${C} L ${C} ${C - R} A ${R} ${R} 0 0 1 ${point(40, R)[0]} ${point(40, R)[1]} Z`} fill="url(#sweep)" />
          <line x1={C} y1={C} x2={C} y2={C - R} stroke="#3fe3ee" strokeOpacity="0.7" />
        </g>
        {placed.map((d) => {
          const idx = MARKETS.findIndex((m) => m.country === d.country);
          const ref = d.publishedAt ?? d.discoveredAt;
          const age = Math.max(0, (now - Date.parse(ref)) / 86_400_000);
          const r = R * (0.08 + 0.92 * Math.min(1, age / WINDOW_DAYS));
          const angle = idx * sector + sector * (0.15 + 0.7 * hash(d.id));
          const [x, y] = point(angle, r);
          const color = d.isDemo ? "#f2c14e" : d.country === "BR" ? "#a07cff" : "#3fe3ee";
          return (
            <a key={d.id} href={safeHref(d.url)} target="_blank" rel="noreferrer noopener">
              <title>{`${d.isDemo ? "[Demonstração] " : ""}${d.title} — ${Math.round(age)} dia(s)`}</title>
              {age < 3 && <circle cx={x} cy={y} r={3} fill="none" stroke={color} className="blip-ping" />}
              <circle cx={x} cy={y} r={3.5} fill={color} />
            </a>
          );
        })}
        <circle cx={C} cy={C} r={3} fill="#a07cff" />
      </svg>
      <figcaption className="mt-2 text-center text-xs text-nevoa">
        Centro: hoje. Borda: {WINDOW_DAYS} dias.{" "}
        {placed.length === 0 ? "Nenhum sinal registrado ainda." : `${placed.length} ${placed.length === 1 ? "sinal posicionado" : "sinais posicionados"}.`}
        {unplaced > 0 && ` ${unplaced} sem país identificado.`}
      </figcaption>
    </figure>
  );
}
