import type { Platform } from "../../shared/domain";

export interface NormalizedLink {
  platform: Platform;
  /**
   * The URL as given, made absolute and valid for display/links (always http/https).
   * e.g. "youtube.com/shorts/123" → "https://youtube.com/shorts/123".
   */
  url: string;
  /** Canonical URL used for deduplication. */
  normalizedUrl: string;
  /** Platform-native id when it can be derived from the URL alone (no network calls). */
  externalId: string | null;
}

export class InvalidUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidUrlError";
  }
}

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "igshid",
  "igsh",
  "si",
  "feature",
  "ref",
  "ref_src",
  "ref_url",
  "is_from_webapp",
  "sender_device",
  "share_app_id",
  "share_link_id",
  "_r",
  "_t",
  "pp",
  "ab_channel",
  "mc_cid",
  "mc_eid",
]);

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function stripHostPrefix(host: string): string {
  return host.toLowerCase().replace(/^(www\.|m\.|mobile\.|old\.|new\.)/, "");
}

/**
 * Normalizes a URL deterministically and offline. Short links that would require
 * following redirects (e.g. vm.tiktok.com) are kept as-is, without external id:
 * we never call third-party endpoints just to resolve them.
 */
export function normalizeUrl(raw: string): NormalizedLink {
  const url = parseHttpUrl(raw);
  const result = normalizeParsed(url);
  return { ...result, url: url.href };
}

const MAX_URL_LENGTH = 2048;
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):(.*)$/i;
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * Parses user input into an absolute http(s) URL. Input without protocol gets
 * "https://". Any other protocol (javascript:, data:, ftp:, file: …), embedded
 * credentials, whitespace and hosts that are not public-looking names are rejected
 * with a clear message.
 */
export function parseHttpUrl(raw: string): URL {
  if (typeof raw !== "string") throw new InvalidUrlError("URL inválida.");
  const input = raw.trim();
  if (input === "") throw new InvalidUrlError("Informe a URL do conteúdo.");
  if (input.length > MAX_URL_LENGTH) throw new InvalidUrlError(`URL muito longa (máximo ${MAX_URL_LENGTH} caracteres).`);
  if (/[\s\u0000-\u001f\u007f]/.test(input)) throw new InvalidUrlError("A URL não pode conter espaços ou caracteres de controle.");

  const scheme = SCHEME_RE.exec(input);
  // "exemplo.com:8080/x" is a host with port, not a scheme.
  const hasScheme = scheme !== null && !/^\d/.test(scheme[2] ?? "");
  if (hasScheme) {
    const proto = scheme![1]!.toLowerCase();
    if (proto !== "http" && proto !== "https") {
      throw new InvalidUrlError(`Protocolo “${proto}:” não permitido. Use apenas links http:// ou https://.`);
    }
  }
  let url: URL;
  try {
    url = new URL(hasScheme ? input : `https://${input}`);
  } catch {
    throw new InvalidUrlError("URL malformada. Exemplo válido: https://www.youtube.com/watch?v=…");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new InvalidUrlError("Use apenas links http:// ou https://.");
  }
  if (url.username || url.password) throw new InvalidUrlError("URLs com usuário ou senha embutidos não são aceitas.");
  const host = url.hostname.toLowerCase();
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  const looksLikeDomain = labels.length >= 2 && labels.every((l) => l.length > 0) && /^[a-z\u00a1-\uffff-]{2,}$|^xn--[a-z0-9-]+$/.test(tld);
  if (!looksLikeDomain && !IPV4_RE.test(host)) {
    throw new InvalidUrlError("Domínio inválido na URL. Exemplo válido: https://www.tiktok.com/@perfil/video/…");
  }
  return url;
}

function normalizeParsed(url: URL): Omit<NormalizedLink, "url"> {
  const host = stripHostPrefix(url.hostname);
  const segments = url.pathname.split("/").filter(Boolean);

  // YouTube ---------------------------------------------------------------
  if (host === "youtu.be" || host === "youtube.com" || host === "music.youtube.com") {
    let id: string | null = null;
    if (host === "youtu.be") id = segments[0] ?? null;
    else if (segments[0] === "watch") id = url.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(segments[0] ?? "")) id = segments[1] ?? null;
    if (id && YT_ID.test(id)) {
      return { platform: "youtube", normalizedUrl: `https://www.youtube.com/watch?v=${id}`, externalId: id };
    }
    return { platform: "youtube", normalizedUrl: genericNormalize(url, "www.youtube.com"), externalId: null };
  }

  // TikTok ----------------------------------------------------------------
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    const vIdx = segments.indexOf("video");
    const user = segments[0]?.startsWith("@") ? segments[0].toLowerCase() : null;
    const id = vIdx >= 0 ? segments[vIdx + 1] : undefined;
    if (user && id && /^\d+$/.test(id)) {
      return { platform: "tiktok", normalizedUrl: `https://www.tiktok.com/${user}/video/${id}`, externalId: id };
    }
    const canonicalHost = host === "tiktok.com" ? "www.tiktok.com" : host;
    return { platform: "tiktok", normalizedUrl: genericNormalize(url, canonicalHost), externalId: null };
  }

  // Instagram -------------------------------------------------------------
  if (host === "instagram.com") {
    if (["p", "reel", "reels", "tv"].includes(segments[0] ?? "") && segments[1]) {
      const code = segments[1];
      return { platform: "instagram", normalizedUrl: `https://www.instagram.com/p/${code}`, externalId: code };
    }
    return { platform: "instagram", normalizedUrl: genericNormalize(url, "www.instagram.com"), externalId: null };
  }

  // Reddit ----------------------------------------------------------------
  if (host === "reddit.com" || host === "redd.it") {
    const cIdx = segments.indexOf("comments");
    const id = host === "redd.it" ? segments[0] : cIdx >= 0 ? segments[cIdx + 1] : undefined;
    if (id && /^[a-z0-9]+$/i.test(id)) {
      return { platform: "reddit", normalizedUrl: `https://www.reddit.com/comments/${id.toLowerCase()}`, externalId: id.toLowerCase() };
    }
    return { platform: "reddit", normalizedUrl: genericNormalize(url, "www.reddit.com"), externalId: null };
  }

  // itch.io ---------------------------------------------------------------
  if (host.endsWith(".itch.io")) {
    const creator = host.slice(0, -".itch.io".length);
    const game = segments[0]?.toLowerCase();
    if (game) {
      return { platform: "itch", normalizedUrl: `https://${creator}.itch.io/${game}`, externalId: `${creator}/${game}` };
    }
    return { platform: "itch", normalizedUrl: `https://${creator}.itch.io`, externalId: null };
  }

  // GitHub ----------------------------------------------------------------
  if (host === "github.com") {
    const [owner, repo] = segments;
    if (owner && repo) {
      const slug = `${owner}/${repo.replace(/\.git$/, "")}`.toLowerCase();
      return { platform: "github", normalizedUrl: `https://github.com/${slug}`, externalId: slug };
    }
    return { platform: "github", normalizedUrl: genericNormalize(url, "github.com"), externalId: null };
  }

  return { platform: "other", normalizedUrl: genericNormalize(url, url.hostname.toLowerCase().replace(/^www\./, "")), externalId: null };
}

function genericNormalize(url: URL, host: string): string {
  const params = [...url.searchParams.entries()]
    .filter(([k]) => !k.toLowerCase().startsWith("utm_") && !TRACKING_PARAMS.has(k.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b));
  const path = url.pathname.replace(/\/+$/, "");
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  return `https://${host}${path}${query}`;
}
