import { useState } from "react";
import type { DiscoveryDto } from "../../shared/api";
import { CATEGORIES, CATEGORY_LABELS, MARKETS } from "../../shared/domain";
import { DiscoveryRow } from "../components/items";
import { Empty, ErrorNote, Panel } from "../components/ui";
import { useApi } from "../useApi";

const select = "rounded border border-linha bg-noite/60 px-2.5 py-1.5 text-sm";

export function Discoveries({ demo }: { demo: boolean }) {
  const [category, setCategory] = useState("");
  const [country, setCountry] = useState("");
  const q = new URLSearchParams({ limit: "100" });
  if (category) q.set("category", category);
  if (country) q.set("country", country);
  if (demo) q.set("demo", "1");
  const { data, error, loading } = useApi<DiscoveryDto[]>(`/api/discoveries?${q}`);
  return (
    <div>
      <h1 className="font-display text-3xl font-semibold">Descobertas</h1>
      <p className="mt-2 max-w-prose text-nevoa">Cada conteúdo individual encontrado, com origem, métricas públicas disponíveis e nível de confiança.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <label className="text-sm text-nevoa">
          Categoria{" "}
          <select className={select} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-nevoa">
          País{" "}
          <select className={select} value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Todos</option>
            {MARKETS.map((m) => (
              <option key={m.country} value={m.country}>
                {m.flag} {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Panel className="mt-4">
        {error && <ErrorNote message={error} />}
        {loading && !data && <p className="text-nevoa">Carregando…</p>}
        {data && data.length === 0 && <Empty>Nenhuma descoberta com esses filtros.</Empty>}
        {data && data.length > 0 && (
          <ul>
            {data.map((d) => (
              <DiscoveryRow key={d.id} d={d} detailed />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
