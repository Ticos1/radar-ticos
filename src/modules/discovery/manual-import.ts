import type { ManualImportRequest, MetricValues } from "../../shared/api";
import { isCategory, isCountry } from "../../shared/domain";
import { toIsoOrNull } from "../core/time";
import { InvalidUrlError, normalizeUrl } from "./normalize-url";
import { metricOrNull, type DiscoveryInput } from "./types";

export class ValidationError extends Error {
  constructor(readonly issues: string[]) {
    super(`Dados inválidos: ${issues.join("; ")}`);
    this.name = "ValidationError";
  }
}

const MAX_TITLE = 300;
const MAX_TEXT = 5000;
const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

function optText(value: unknown, max: number, field: string, issues: string[]): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    issues.push(`${field} deve ser texto`);
    return null;
  }
  const t = value.trim();
  if (t.length > max) issues.push(`${field} excede ${max} caracteres`);
  return t === "" ? null : t.slice(0, max);
}

/**
 * Validates a manual import (TikTok, Instagram or any URL observed by hand) and
 * converts it into a DiscoveryInput. Nothing is fetched from the URL: every value
 * comes from the person who observed it, and is labelled as such.
 */
export function parseManualImport(body: unknown, now: string): DiscoveryInput {
  const issues: string[] = [];
  if (typeof body !== "object" || body === null) throw new ValidationError(["corpo da requisição ausente"]);
  const req = body as Partial<ManualImportRequest>;

  if (typeof req.url !== "string" || req.url.trim() === "") issues.push("url é obrigatória");
  let link: ReturnType<typeof normalizeUrl> | null = null;
  if (typeof req.url === "string" && req.url.trim() !== "") {
    try {
      link = normalizeUrl(req.url);
    } catch (e) {
      issues.push(e instanceof InvalidUrlError ? e.message : "URL inválida");
    }
  }
  const title = optText(req.title, MAX_TITLE, "title", issues);
  if (!title) issues.push("title é obrigatório (título original observado)");
  const description = optText(req.description, MAX_TEXT, "description", issues);
  const authorName = optText(req.authorName, 200, "authorName", issues);
  const licenseInfo = optText(req.licenseInfo, 500, "licenseInfo", issues);
  const notes = optText(req.notes, MAX_TEXT, "notes", issues);

  let country: DiscoveryInput["country"] = null;
  if (req.country != null && req.country !== ("" as never)) {
    if (isCountry(req.country)) country = req.country;
    else issues.push("country deve ser US, GB, JP, KR ou BR");
  }
  let category: DiscoveryInput["category"] = null;
  if (req.category != null && req.category !== ("" as never)) {
    if (isCategory(req.category)) category = req.category;
    else issues.push("category inválida");
  }
  let language: string | null = null;
  if (req.language != null && req.language !== "") {
    if (typeof req.language === "string" && LANGUAGE_RE.test(req.language.trim())) language = req.language.trim();
    else issues.push("language deve ser um código BCP 47 (ex.: en-US, ja-JP, pt-BR)");
  }
  let publishedAt: string | null = null;
  if (req.publishedAt != null && req.publishedAt !== "") {
    publishedAt = toIsoOrNull(req.publishedAt);
    if (!publishedAt) issues.push("publishedAt deve ser uma data válida");
    else if (Date.parse(publishedAt) > Date.parse(now) + 86_400_000) issues.push("publishedAt não pode estar no futuro");
  }
  let observedAt: string | null = null;
  if (req.observedAt != null && req.observedAt !== "") {
    observedAt = toIsoOrNull(req.observedAt);
    if (!observedAt) issues.push("observedAt deve ser uma data válida");
  }

  let metrics: MetricValues | null = null;
  if (req.metrics != null) {
    if (typeof req.metrics !== "object") issues.push("metrics deve ser um objeto");
    else {
      const m = req.metrics;
      metrics = {
        views: metricOrNull(m.views),
        likes: metricOrNull(m.likes),
        comments: metricOrNull(m.comments),
        shares: metricOrNull(m.shares),
        saves: metricOrNull(m.saves),
      };
      for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
        if (v !== null && v !== undefined && v !== "" && metricOrNull(v) === null) issues.push(`metrics.${k} deve ser um número ≥ 0`);
      }
    }
  }

  if (issues.length || !link || !title) throw new ValidationError(issues);

  const evidence = ["Registrado manualmente; valores informados por observação humana."];
  if (country) evidence.push(`País informado manualmente: ${country}.`);
  if (metrics && Object.values(metrics).some((v) => v !== null)) {
    evidence.push(`Métricas observadas manualmente em ${observedAt ?? now}.`);
  }
  if (notes) evidence.push(`Notas: ${notes}`);

  return {
    sourceId: "manual",
    platform: link.platform,
    externalId: link.externalId,
    // Absolute, protocol-bearing URL for display; normalizedUrl stays the dedup key.
    url: link.url,
    normalizedUrl: link.normalizedUrl,
    title,
    description,
    authorName,
    authorId: null,
    country,
    countryBasis: country ? "manual" : null,
    language,
    category,
    publishedAt,
    licenseInfo,
    // Manually observed data is plausible but unverified by an API.
    confidence: "medium",
    evidence,
    ingestMethod: "manual",
    isDemo: false,
    // Human observation: independent evidence, usable by Radar Ticos' own analyses.
    analysisAllowed: true,
    dataPolicy: null,
    apiDataClass: null,
    metrics,
    metricsObservedAt: observedAt ?? now,
  };
}
