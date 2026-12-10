import { describe, expect, it } from "vitest";
import { classifyBrazilGap } from "../src/modules/brazil_gap/classify";
import { assignToClusters, tokenize } from "../src/modules/discovery/similarity";
import { classifyTrendStage } from "../src/modules/discovery/stage";

const base = { distinctCountries: 1, firstPublishedAt: null, lastPublishedAt: null, recentCount: 0 };

describe("trend stage", () => {
  it("never classifies a single item as a trend", () => {
    const r = classifyTrendStage({ ...base, discoveryCount: 1, distinctCreators: 1, recentCount: 1 });
    expect(r.stage).toBe("individual");
    expect(r.reason).toMatch(/não comprova tendência/);
  });
  it("many videos from one creator are still individual", () => {
    expect(classifyTrendStage({ ...base, discoveryCount: 10, distinctCreators: 1 }).stage).toBe("individual");
  });
  it("recurring format → emerging → consolidated", () => {
    expect(classifyTrendStage({ ...base, discoveryCount: 2, distinctCreators: 2 }).stage).toBe("recurring_format");
    expect(classifyTrendStage({ ...base, discoveryCount: 4, distinctCreators: 3, recentCount: 3 }).stage).toBe("emerging");
    expect(
      classifyTrendStage({
        discoveryCount: 12,
        distinctCreators: 8,
        distinctCountries: 3,
        firstPublishedAt: "2026-09-01T00:00:00Z",
        lastPublishedAt: "2026-12-01T00:00:00Z",
        recentCount: 2,
      }),
    ).toMatchObject({ stage: "consolidated", confidence: "high" });
  });
});

describe("brazil gap", () => {
  it("does not claim a gap when Brazil was never searched", () => {
    expect(classifyBrazilGap({ internationalCount: 5, brazilCount: 0, brazilRecentCount: 0, brazilCoverageChecked: false }).status).toBe("insufficient_data");
  });
  it("classifies underexplored / emerging / explored", () => {
    expect(classifyBrazilGap({ internationalCount: 5, brazilCount: 0, brazilRecentCount: 0, brazilCoverageChecked: true }).status).toBe("underexplored");
    expect(classifyBrazilGap({ internationalCount: 5, brazilCount: 2, brazilRecentCount: 1, brazilCoverageChecked: true }).status).toBe("emerging_br");
    expect(classifyBrazilGap({ internationalCount: 5, brazilCount: 9, brazilRecentCount: 1, brazilCoverageChecked: true }).status).toBe("explored");
  });
  it("uses the exact Sprint labels wording for underexplored", () => {
    const r = classifyBrazilGap({ internationalCount: 1, brazilCount: 0, brazilRecentCount: 0, brazilCoverageChecked: true });
    expect(r.reason).toMatch(/fontes verificadas/);
  });
});

describe("similarity grouping", () => {
  it("tokenizes Latin words and CJK bigrams, ignoring the word Pokémon", () => {
    const t = tokenize("Pokémon Nuzlocke Challenge ポケモン縛り");
    expect(t.has("nuzlocke")).toBe(true);
    expect(t.has("pokemon")).toBe(false);
    expect(t.has("縛り")).toBe(true);
  });
  it("groups similar titles within the same category, keeps others apart", () => {
    const { assignments, newClusters } = assignToClusters(
      [
        { id: "a", text: "Pokemon nuzlocke random types challenge", category: "gameplay_challenges" },
        { id: "b", text: "Nuzlocke challenge but random types every route", category: "gameplay_challenges" },
        { id: "c", text: "AI generated pokemon roguelike game", category: "ai_games" },
        { id: "d", text: "Nuzlocke challenge random types", category: "ai_games" },
      ],
      [],
    );
    const key = (id: string) => assignments.find((x) => x.itemId === id)!.clusterKey;
    expect(key("a")).toBe(key("b"));
    expect(key("c")).not.toBe(key("a"));
    expect(key("d")).not.toBe(key("a")); // different category
    expect(newClusters).toHaveLength(3);
  });
});
