import { fetchJson, type FetchPolicy, DEFAULT_FETCH_POLICY } from "../sources/http";

// Minimal typed subset of the YouTube Data API v3 responses we use.
export interface YtSearchResponse {
  items?: { id?: { kind?: string; videoId?: string } }[];
}
export interface YtVideo {
  id: string;
  snippet?: {
    publishedAt?: string;
    channelId?: string;
    channelTitle?: string;
    title?: string;
    description?: string;
    defaultLanguage?: string;
    defaultAudioLanguage?: string;
  };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  status?: { license?: "youtube" | "creativeCommon"; privacyStatus?: string };
}
export interface YtVideosResponse {
  items?: YtVideo[];
}

const API = "https://www.googleapis.com/youtube/v3";

/** Quota cost (units) per the official documentation. */
export const QUOTA_COST = { "search.list": 100, "videos.list": 1 } as const;

export class YouTubeClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly policy: FetchPolicy = DEFAULT_FETCH_POLICY,
  ) {}

  private redact = (s: string) => s.split(this.apiKey).join("***");

  async search(params: { q: string; regionCode: string; relevanceLanguage: string; publishedAfter: string; maxResults: number }): Promise<string[]> {
    const url = new URL(`${API}/search`);
    url.search = new URLSearchParams({
      part: "id", // ids only; full snippets come from videos.list (1 unit per 50 videos)
      type: "video",
      q: params.q,
      regionCode: params.regionCode,
      relevanceLanguage: params.relevanceLanguage,
      publishedAfter: params.publishedAfter,
      maxResults: String(params.maxResults),
      order: "relevance",
      safeSearch: "moderate",
      key: this.apiKey,
    }).toString();
    const res = await fetchJson<YtSearchResponse>(url.toString(), {}, this.policy, this.fetcher, this.redact);
    return (res.items ?? []).map((i) => i.id?.videoId).filter((id): id is string => typeof id === "string");
  }

  async videos(ids: string[]): Promise<YtVideo[]> {
    if (ids.length === 0) return [];
    if (ids.length > 50) throw new Error("videos.list accepts at most 50 ids");
    const url = new URL(`${API}/videos`);
    url.search = new URLSearchParams({ part: "snippet,statistics,status", id: ids.join(","), key: this.apiKey }).toString();
    const res = await fetchJson<YtVideosResponse>(url.toString(), {}, this.policy, this.fetcher, this.redact);
    return res.items ?? [];
  }
}
