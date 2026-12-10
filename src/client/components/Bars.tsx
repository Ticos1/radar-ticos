import type { DistributionEntry } from "../../shared/api";
import { Empty } from "./ui";

export function Bars({ entries, label, emptyText }: { entries: DistributionEntry[]; label: (key: string) => string; emptyText: string }) {
  if (entries.length === 0) return <Empty>{emptyText}</Empty>;
  const max = Math.max(...entries.map((e) => e.count));
  const total = entries.reduce((s, e) => s + e.count, 0);
  return (
    <ul className="space-y-2.5">
      {entries.map((e) => (
        <li key={e.key}>
          <div className="mb-1 flex justify-between gap-2 text-sm">
            <span className="truncate">{label(e.key)}</span>
            <span className="font-display tabular-nums text-nevoa">
              {e.count} <span className="text-xs">({Math.round((e.count / total) * 100)}%)</span>
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-linha" aria-hidden>
            <div className="h-1.5 rounded-full bg-gradient-to-r from-ultra-forte to-ciano" style={{ width: `${(e.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
