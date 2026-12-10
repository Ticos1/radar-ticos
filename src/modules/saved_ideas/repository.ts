import { newId } from "../core/ids";
import { ValidationError } from "../discovery/manual-import";

export const IDEA_STATUSES = ["idea", "planned", "recorded", "published", "dropped"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

export interface SavedIdeaDto {
  id: string;
  opportunityId: string | null;
  discoveryId: string | null;
  title: string;
  notes: string | null;
  adaptationPlan: string | null;
  status: IdeaStatus;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  opportunity_id: string | null;
  discovery_id: string | null;
  title: string;
  notes: string | null;
  adaptation_plan: string | null;
  status: IdeaStatus;
  created_at: string;
  updated_at: string;
}

const toDto = (r: Row): SavedIdeaDto => ({
  id: r.id,
  opportunityId: r.opportunity_id,
  discoveryId: r.discovery_id,
  title: r.title,
  notes: r.notes,
  adaptationPlan: r.adaptation_plan,
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export async function createSavedIdea(db: D1Database, body: unknown, now: string): Promise<SavedIdeaDto> {
  const b = (body ?? {}) as Record<string, unknown>;
  const title = str(b.title, 300);
  if (!title) throw new ValidationError(["title é obrigatório"]);
  const status = (IDEA_STATUSES as readonly string[]).includes(b.status as string) ? (b.status as IdeaStatus) : "idea";
  const id = newId();
  await db
    .prepare(
      `INSERT INTO saved_ideas (id, opportunity_id, discovery_id, title, notes, adaptation_plan, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`,
    )
    .bind(id, str(b.opportunityId, 64), str(b.discoveryId, 64), title, str(b.notes, 5000), str(b.adaptationPlan, 5000), status, now)
    .run();
  if (typeof b.opportunityId === "string") {
    await db.prepare("UPDATE opportunities SET status = 'saved', updated_at = ?1 WHERE id = ?2").bind(now, b.opportunityId).run();
  }
  return toDto((await db.prepare("SELECT * FROM saved_ideas WHERE id = ?1").bind(id).first<Row>())!);
}

export async function listSavedIdeas(db: D1Database): Promise<SavedIdeaDto[]> {
  const { results } = await db.prepare("SELECT * FROM saved_ideas ORDER BY updated_at DESC LIMIT 200").all<Row>();
  return results.map(toDto);
}
