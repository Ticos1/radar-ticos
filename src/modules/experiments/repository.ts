import { newId } from "../core/ids";
import { ValidationError } from "../discovery/manual-import";

export interface ExperimentDto {
  id: string;
  savedIdeaId: string | null;
  title: string;
  hypothesis: string | null;
  platform: string | null;
  publishedUrl: string | null;
  status: "planned" | "running" | "done";
  resultNotes: string | null;
  createdAt: string;
}

interface Row {
  id: string;
  saved_idea_id: string | null;
  title: string;
  hypothesis: string | null;
  platform: string | null;
  published_url: string | null;
  status: ExperimentDto["status"];
  result_notes: string | null;
  created_at: string;
}

const toDto = (r: Row): ExperimentDto => ({
  id: r.id,
  savedIdeaId: r.saved_idea_id,
  title: r.title,
  hypothesis: r.hypothesis,
  platform: r.platform,
  publishedUrl: r.published_url,
  status: r.status,
  resultNotes: r.result_notes,
  createdAt: r.created_at,
});

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Experiments track Ticos' own adaptations (results are entered manually). */
export async function createExperiment(db: D1Database, body: unknown, now: string): Promise<ExperimentDto> {
  const b = (body ?? {}) as Record<string, unknown>;
  const title = str(b.title, 300);
  if (!title) throw new ValidationError(["title é obrigatório"]);
  const status = ["planned", "running", "done"].includes(b.status as string) ? (b.status as ExperimentDto["status"]) : "planned";
  const id = newId();
  await db
    .prepare(
      `INSERT INTO experiments (id, saved_idea_id, title, hypothesis, platform, published_url, status, result_notes, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
    )
    .bind(id, str(b.savedIdeaId, 64), title, str(b.hypothesis, 2000), str(b.platform, 50), str(b.publishedUrl, 2000), status, str(b.resultNotes, 5000), now)
    .run();
  return toDto((await db.prepare("SELECT * FROM experiments WHERE id = ?1").bind(id).first<Row>())!);
}

export async function listExperiments(db: D1Database): Promise<ExperimentDto[]> {
  const { results } = await db.prepare("SELECT * FROM experiments ORDER BY created_at DESC LIMIT 200").all<Row>();
  return results.map(toDto);
}
