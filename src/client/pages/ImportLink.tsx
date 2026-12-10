import { useState, type FormEvent } from "react";
import type { ManualImportRequest, ManualImportResponse } from "../../shared/api";
import { CATEGORIES, CATEGORY_LABELS, MARKETS } from "../../shared/domain";
import { api, ApiRequestError } from "../api";
import { DiscoveryRow } from "../components/items";
import { Button, ErrorNote, Panel } from "../components/ui";

const field = "mt-1 w-full rounded border border-linha bg-noite/60 px-3 py-2 text-sm text-texto placeholder:text-nevoa/60 focus:border-ultra focus:outline-none";

export function ImportLink() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; details?: string[] } | null>(null);
  const [result, setResult] = useState<ManualImportResponse | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const get = (k: string) => {
      const v = String(form.get(k) ?? "").trim();
      return v === "" ? null : v;
    };
    const num = (k: string) => {
      const v = get(k);
      return v === null ? null : Number(v.replace(/[.\s]/g, "").replace(",", "."));
    };
    const body: ManualImportRequest = {
      url: get("url") ?? "",
      title: get("title") ?? "",
      description: get("description"),
      authorName: get("authorName"),
      country: get("country") as ManualImportRequest["country"],
      language: get("language"),
      category: get("category") as ManualImportRequest["category"],
      publishedAt: get("publishedAt"),
      licenseInfo: get("licenseInfo"),
      notes: get("notes"),
      observedAt: get("observedAt") ? new Date(get("observedAt")!).toISOString() : null,
      metrics: { views: num("views"), likes: num("likes"), comments: num("comments"), shares: num("shares"), saves: num("saves") },
    };
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await api<ManualImportResponse>("/api/discoveries/manual", { method: "POST", body: JSON.stringify(body) });
      setResult(res);
      if (res.created) formEl.reset();
    } catch (err) {
      const details = err instanceof ApiRequestError && Array.isArray(err.details) ? (err.details as string[]) : undefined;
      setError({ message: err instanceof Error ? err.message : String(err), details });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="lg:col-span-4">
        <h1 className="font-display text-3xl font-semibold">Importar link</h1>
        <p className="mt-2 max-w-prose text-nevoa">
          Para TikTok, Instagram e qualquer conteúdo sem API apropriada. Registre apenas o que você observou: campos vazios ficam como “indisponível”, nunca como zero.
        </p>
        <p className="mt-3 max-w-prose text-sm text-nevoa">
          Links repetidos (mesmo vídeo com outra variação de URL) atualizam o registro existente e adicionam uma nova medição ao histórico.
        </p>
      </div>
      <Panel className="lg:col-span-8">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <label className="sm:col-span-2 text-sm">
            URL do conteúdo *
            <input name="url" required type="url" inputMode="url" placeholder="https://www.tiktok.com/@criador/video/…" className={field} />
          </label>
          <label className="sm:col-span-2 text-sm">
            Título original *
            <input name="title" required maxLength={300} placeholder="Como aparece na plataforma, no idioma original" className={field} />
          </label>
          <label className="sm:col-span-2 text-sm">
            Descrição original
            <textarea name="description" rows={3} maxLength={5000} className={field} />
          </label>
          <label className="text-sm">
            Criador
            <input name="authorName" maxLength={200} placeholder="@perfil" className={field} />
          </label>
          <label className="text-sm">
            País do conteúdo
            <select name="country" className={field} defaultValue="">
              <option value="">Não sei</option>
              {MARKETS.map((m) => (
                <option key={m.country} value={m.country}>
                  {m.flag} {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Categoria
            <select name="category" className={field} defaultValue="">
              <option value="">Classificar depois</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Idioma (BCP 47)
            <input name="language" placeholder="en-US, ja-JP, ko-KR, pt-BR" className={field} />
          </label>
          <label className="text-sm">
            Data de publicação
            <input name="publishedAt" type="date" className={field} />
          </label>
          <label className="text-sm">
            Licença ou condições de uso
            <input name="licenseInfo" maxLength={500} placeholder="Se identificável" className={field} />
          </label>
          <fieldset className="sm:col-span-2 grid grid-cols-2 gap-3 rounded border border-linha p-3 sm:grid-cols-6">
            <legend className="px-1 text-sm">Métricas observadas (opcional)</legend>
            {[
              ["views", "Visualizações"],
              ["likes", "Curtidas"],
              ["comments", "Comentários"],
              ["shares", "Compartilh."],
              ["saves", "Salvos"],
            ].map(([k, l]) => (
              <label key={k} className="text-xs text-nevoa">
                {l}
                <input name={k} inputMode="numeric" className={field} />
              </label>
            ))}
            <label className="col-span-2 text-xs text-nevoa sm:col-span-1">
              Observado em
              <input name="observedAt" type="datetime-local" className={field} />
            </label>
          </fieldset>
          <label className="sm:col-span-2 text-sm">
            Notas
            <textarea name="notes" rows={2} maxLength={5000} placeholder="Por que isso chamou atenção?" className={field} />
          </label>
          <div className="sm:col-span-2 flex items-center gap-3">
            <Button type="submit" disabled={busy}>
              {busy ? "Importando…" : "Importar link"}
            </Button>
          </div>
        </form>
        <div className="mt-4 space-y-3" aria-live="polite">
          {error && (
            <div>
              <ErrorNote message={error.message} />
              {error.details && (
                <ul className="mt-2 list-disc pl-5 text-sm text-alerta">
                  {error.details.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {result && (
            <div className="rounded border border-ciano/40 bg-ciano/5 p-3">
              <p className="text-sm text-ciano">
                {result.created ? "Link importado." : "Link já existia: registro atualizado."}
                {result.metricSnapshotRecorded && " Medição adicionada ao histórico."}
              </p>
              <ul>
                <DiscoveryRow d={result.discovery} detailed />
              </ul>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
