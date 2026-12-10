import { describe, expect, it } from "vitest";
import { InvalidUrlError, normalizeUrl } from "../src/modules/discovery/normalize-url";

describe("normalizeUrl", () => {
  it.each([
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share&t=10", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
    ["youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
  ])("canonicalizes YouTube variants: %s", (input, expected) => {
    const r = normalizeUrl(input);
    expect(r.platform).toBe("youtube");
    expect(r.normalizedUrl).toBe(expected);
    expect(r.externalId).toBe("dQw4w9WgXcQ");
  });

  it("canonicalizes TikTok video URLs and drops tracking params", () => {
    const r = normalizeUrl("https://www.tiktok.com/@Ticos/video/7300000000000000000?is_from_webapp=1&sender_device=pc");
    expect(r).toEqual({
      platform: "tiktok",
      normalizedUrl: "https://www.tiktok.com/@ticos/video/7300000000000000000",
      externalId: "7300000000000000000",
      // M1: the absolute URL as typed (with protocol) is kept for display; normalizedUrl is for dedup.
      url: "https://www.tiktok.com/@Ticos/video/7300000000000000000?is_from_webapp=1&sender_device=pc",
    });
  });

  it("keeps TikTok short links without resolving them (no network calls)", () => {
    const r = normalizeUrl("https://vm.tiktok.com/ZMabc123/");
    expect(r.platform).toBe("tiktok");
    expect(r.externalId).toBeNull();
    expect(r.normalizedUrl).toBe("https://vm.tiktok.com/ZMabc123");
  });

  it("treats Instagram reels and posts with the same shortcode as the same item", () => {
    expect(normalizeUrl("https://www.instagram.com/reel/Cabc123/?igsh=xyz").normalizedUrl).toBe(normalizeUrl("https://instagram.com/p/Cabc123").normalizedUrl);
  });

  it("normalizes Reddit, itch.io and GitHub", () => {
    expect(normalizeUrl("https://old.reddit.com/r/pokemon/comments/1AbC2d/some_title/").externalId).toBe("1abc2d");
    expect(normalizeUrl("https://creator.itch.io/PokeGame?utm_source=x")).toMatchObject({ platform: "itch", externalId: "creator/pokegame" });
    expect(normalizeUrl("https://github.com/Owner/Repo.git/tree/main")).toMatchObject({ normalizedUrl: "https://github.com/owner/repo" });
  });

  it("sorts params and strips utm_* for generic URLs", () => {
    expect(normalizeUrl("https://www.example.com/a/?b=2&utm_source=x&a=1#frag").normalizedUrl).toBe("https://example.com/a?a=1&b=2");
  });

  it("M1: input without protocol becomes an absolute https URL for display", () => {
    const r = normalizeUrl("youtube.com/shorts/123");
    expect(r.url).toBe("https://youtube.com/shorts/123");
    expect(normalizeUrl("example.com/page").url).toBe("https://example.com/page");
    expect(normalizeUrl("http://example.com/x").url).toBe("http://example.com/x");
    expect(normalizeUrl("example.com:8080/x").url).toBe("https://example.com:8080/x");
  });

  it.each([
    ["", /vazi|informe/i],
    ["mailto:a@b.com", /Protocolo/],
    ["data:text/html,<script>alert(1)</script>", /Protocolo/],
    ["file:///etc/passwd", /Protocolo/],
    ["https://user:pass@example.com/", /credenciais|usuário/i],
    ["https://exa mple.com/", /espaço|inválid/i],
    ["https://localhost/x", /domínio|inválid/i],
    ["https://" + "a".repeat(2100) + ".com", /longa|caracteres/i],
  ])("rejects %s with a clear message", (input, message) => {
    expect(() => normalizeUrl(input)).toThrow(InvalidUrlError);
    expect(() => normalizeUrl(input)).toThrow(message);
  });

  it("rejects invalid or non-http URLs", () => {
    expect(() => normalizeUrl("javascript:alert(1)")).toThrow(InvalidUrlError);
    expect(() => normalizeUrl("not a url")).toThrow(InvalidUrlError);
    expect(() => normalizeUrl("ftp://example.com/file")).toThrow(InvalidUrlError);
  });
});
