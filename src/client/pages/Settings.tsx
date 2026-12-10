import { useState } from "react";
import type { ScoringWeights } from "../../shared/api";
import { api, adminToken } from "../api";
import { Button, ErrorNote, Panel } from "../components/ui";
import { useApi } from "../useApi";

const LABELS: Record<keyof ScoringWeights, string> = {
  growth: "Crescimento observado",
  recency: "Recência",
  pokemonRelevance: "Relevância Pokémon",
  originality: "Originalidade",
  brazilGap: "Lacuna no Brasil",
  adaptationFeasibility: "Viabilidade de adaptação",
};

export function Settings({ demo, onDemoChange }: { demo: boolean; onDemoChange: (v: boolean) => void }) {
  const [token, setToken] = useState(adminToken.get());
  const [saved, setSaved] = useState<string | null>(null);
  const w = useApi<{ weights: ScoringWeights; defaults: ScoringWeights }>("/api/settings/scoring-weights");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const current = w.data?.weights;
  const values = current ? Object.fromEntries(Object.entries(current).map(([k, v]) => [k, draft[k] ?? String(Math.round(v * 100))])) : {};
  const total = Object.values(values).reduce((s, v) => s + (Number(v) || 0), 0);

  async function saveWeights() {
    setError(null);
    try {
      const body = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, (Number(v) || 0) / 100]));
      await api("/api/settings/scoring-weights", { method: "PUT", body: JSON.stringify(body) });
      setDraft({});
      await w.reload();
      setSaved("Pesos salvos. As oportunidades serão recalculadas na próxima pesquisa.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function demoData(method: "POST" | "DELETE") {
    setError(null);
    try {
      await api("/api/demo", { method });
      setSaved(method === "POST" ? "Dados de demonstração criados. Ative a exibição para vê-los." : "Dados de demonstração removidos.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <h1 className="font-display text-3xl font-semibold">Ajustes</h1>
        {saved && <p className="mt-2 text-sm text-ciano" role="status">{saved}</p>}
        {error && <div className="mt-2"><ErrorNote message={error} /></div>}
      </div>
      <Panel title="Acesso de administrador">
        <p className="text-sm text-nevoa">
          Todo o painel exige autenticação no servidor: Cloudflare Access (recomendado) ou o token do secret ADMIN_TOKEN. O token fica apenas nesta aba (sessionStorage) e é apagado ao fechá-la; nunca é gravado de forma permanente no navegador.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-label="Token de administrador"
            autoComplete="off"
            className="flex-1 rounded border border-linha bg-noite/60 px-3 py-2 text-sm"
          />
          <Button
            onClick={() => {
              adminToken.set(token.trim());
              setSaved(token.trim() ? "Token guardado nesta aba até ela ser fechada." : "Token removido.");
            }}
          >
            Salvar token
          </Button>
        </div>
      </Panel>
      <Panel title="Dados de demonstração">
        <p className="text-sm text-nevoa">
          Exemplos fictícios para visualizar a interface, sempre marcados como demonstração e separados dos dados reais.
        </p>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={demo} onChange={(e) => onDemoChange(e.target.checked)} className="h-4 w-4 accent-[#f2c14e]" />
          Mostrar dados de demonstração
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="ghost" onClick={() => demoData("POST")}>
            Criar dados de demonstração
          </Button>
          <Button variant="ghost" onClick={() => demoData("DELETE")}>
            Remover dados de demonstração
          </Button>
        </div>
      </Panel>
      <Panel title="Pesos da pontuação" className="lg:col-span-2">
        {w.error && <ErrorNote message={w.error} />}
        {current && (
          <>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {(Object.keys(LABELS) as (keyof ScoringWeights)[]).map((k) => (
                <label key={k} className="text-sm">
                  {LABELS[k]}
                  <span className="mt-1 flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={values[k]}
                      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                      className="w-full rounded border border-linha bg-noite/60 px-2 py-1.5 tabular-nums"
                    />
                    %
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className={`text-sm ${total === 100 ? "text-nevoa" : "text-alerta"}`}>Soma: {total}% (precisa ser 100%)</span>
              <Button onClick={saveWeights} disabled={total !== 100}>
                Salvar pesos
              </Button>
              <Button variant="ghost" onClick={() => setDraft(Object.fromEntries(Object.entries(w.data!.defaults).map(([k, v]) => [k, String(Math.round(v * 100))])))}>
                Restaurar padrão
              </Button>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
