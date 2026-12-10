// Lightweight, dependency-free text similarity for grouping similar content.
// Latin text → words; Japanese/Korean/Chinese text → character bigrams (no
// tokenizer is available offline in Workers). Deterministic and cheap in CPU.

const STOPWORDS = new Set(
  (
    "the and for with you your this that from are was were have has had but not all can out new how what why who " +
    "into just get got its it's our will one two vs part ep episode video videos shorts short official full " +
    "com para por uma umas uns que como mais mas sem seu sua dos das nos nas pelo pela isso esse essa este esta " +
    "sobre ate até muito quando onde meu minha"
  ).split(/\s+/),
);

/** Words too common in this domain to discriminate formats (kept for relevance scoring, not similarity). */
const DOMAIN_COMMON = new Set(["pokemon", "pokémon", "pokemons", "ポケモン", "포켓몬", "ポケ", "켓몬", "포켓"]);

const CJK_RUN = /[぀-ヿ㐀-鿿가-힯]+/g;
const LATIN_WORD = /[a-z0-9à-ÿ]+/g;

export function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  const t = text.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+/g, " ").replace(/#/g, " ");
  for (const word of t.match(LATIN_WORD) ?? []) {
    const w = stripAccents(word);
    if (w.length < 3 || STOPWORDS.has(w) || DOMAIN_COMMON.has(w) || /^\d+$/.test(w)) continue;
    out.add(w);
  }
  for (const run of t.match(CJK_RUN) ?? []) {
    if (run.length === 1) continue;
    for (let i = 0; i < run.length - 1; i++) {
      const bigram = run.slice(i, i + 2);
      if (!DOMAIN_COMMON.has(bigram)) out.add(bigram);
    }
  }
  return out;
}

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Overlap coefficient against a cluster profile: how much of the item's
 * vocabulary is shared with the cluster. More tolerant than Jaccard for long
 * cluster profiles.
 */
export function overlap(item: Set<string>, profile: Set<string>): number {
  if (item.size === 0 || profile.size === 0) return 0;
  let inter = 0;
  for (const x of item) if (profile.has(x)) inter++;
  return inter / Math.min(item.size, profile.size);
}

export interface ClusterableItem {
  id: string;
  text: string;
  category: string | null;
}

export interface ClusterProfile {
  key: string; // stable id of an existing trend, or a temp key
  category: string | null;
  tokens: Set<string>;
}

export interface Assignment {
  itemId: string;
  clusterKey: string;
  similarity: number;
  isNewCluster: boolean;
}

/**
 * Incremental grouping: each item joins the most similar existing profile of the
 * same category (similarity ≥ threshold), otherwise it starts a new cluster that
 * later items in the same run may join. Existing assignments are never moved,
 * which keeps trend ids stable across daily scans.
 */
export function assignToClusters(
  items: ClusterableItem[],
  existing: ClusterProfile[],
  threshold = 0.5,
  minSharedTokens = 2,
): { assignments: Assignment[]; newClusters: ClusterProfile[] } {
  const profiles = existing.map((p) => ({ ...p, tokens: new Set(p.tokens) }));
  const newClusters: ClusterProfile[] = [];
  const assignments: Assignment[] = [];
  let counter = 0;
  for (const item of items) {
    const tokens = tokenize(item.text);
    let best: { p: ClusterProfile; sim: number } | null = null;
    for (const p of profiles) {
      if (p.category !== item.category) continue;
      let shared = 0;
      for (const x of tokens) if (p.tokens.has(x)) shared++;
      if (shared < minSharedTokens) continue;
      const sim = overlap(tokens, p.tokens);
      if (sim >= threshold && (!best || sim > best.sim)) best = { p, sim };
    }
    if (best) {
      for (const x of tokens) best.p.tokens.add(x);
      assignments.push({ itemId: item.id, clusterKey: best.p.key, similarity: round2(best.sim), isNewCluster: false });
    } else {
      const p: ClusterProfile = { key: `new:${counter++}`, category: item.category, tokens: new Set(tokens) };
      profiles.push(p);
      newClusters.push(p);
      assignments.push({ itemId: item.id, clusterKey: p.key, similarity: 1, isNewCluster: true });
    }
  }
  return { assignments, newClusters };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Deterministic, human-readable signature from the most informative tokens. */
export function signatureOf(tokens: Iterable<string>, max = 6): string {
  return [...tokens].sort().slice(0, max).join("|");
}
