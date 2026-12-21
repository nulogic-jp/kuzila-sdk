import { describe, expect, it } from "vitest";
import {
  areaOf,
  countBrand,
  diffLedger,
  findFinalBlockers,
  findMissingKeepTokens,
  KEEP_TOKENS,
} from "../scripts/check-brand";

describe("countBrand", () => {
  it("旧ドメイン・表示名・識別子を分けて数える", () => {
    expect(
      countBrand(
        'const API = "https://api.cozeni.net";\n// Cozeni の SDK\nthrow new CozeniError("x");',
      ),
    ).toEqual({ domain: 1, display: 1, ident: 1 });
  });

  it("理由つきの brand-keep がある行は legacy に数える（理由が空なら印にしない）", () => {
    expect(countBrand("api.cozeni.net // brand-keep: 旧APIの照合先")).toEqual({
      legacy: 1,
    });
    expect(countBrand("api.cozeni.net // brand-keep:")).toEqual({ domain: 1 });
  });
});

describe("countBrand のすり抜けと誤検知", () => {
  it("正規表現でエスケープした旧ドメインも domain に数える", () => {
    expect(countBrand("const RE = /checkout\\.cozeni\\.net/;")).toEqual({
      domain: 1,
    });
  });

  it("別の語の末尾にある Cozeni（useCozeni など）は数えない", () => {
    expect(countBrand("export function useCozeni() {}")).toEqual({});
  });
});

describe("areaOf", () => {
  it("配布物（src・skills・examples・README）は利用者の領域", () => {
    for (const path of [
      "src/transport.ts",
      "skills/cozeni-setup/SKILL.md",
      "examples/nextjs/app/page.tsx",
      "README.md",
    ])
      expect(areaOf(path)).toBe("user");
  });

  it("テストと予約物は内部、それ以外は設定", () => {
    expect(areaOf("tests/sdk.test.ts")).toBe("internal");
    expect(areaOf("reserved/cozeni/package.json")).toBe("internal");
    expect(areaOf("package.json")).toBe("config");
  });
});

describe("diffLedger", () => {
  it("domain・display・legacy の増減を拾い、ident は見ない", () => {
    expect(
      diffLedger(
        { "src/a.ts": { domain: 1, ident: 3 } },
        { "src/a.ts": { domain: 2, ident: 9 } },
      ),
    ).toEqual([{ file: "src/a.ts", category: "domain", before: 1, after: 2 }]);
  });
});

describe("findFinalBlockers", () => {
  it("切替後は配布物の旧ドメイン・表示名と、設定の旧ドメインを残さない", () => {
    expect(
      findFinalBlockers({
        "src/a.ts": { domain: 1, display: 2, legacy: 1 },
        "package.json": { domain: 1, display: 1 },
        "tests/a.test.ts": { domain: 5 },
      }),
    ).toEqual([
      { file: "src/a.ts", category: "domain", count: 1 },
      { file: "src/a.ts", category: "display", count: 2 },
      { file: "package.json", category: "domain", count: 1 },
    ]);
  });
});

describe("findMissingKeepTokens", () => {
  it("一括置換で消えた据え置き識別子を見つける", () => {
    const text = KEEP_TOKENS.filter((t) => t !== "cozeni_customer").join("\n");
    expect(findMissingKeepTokens([text])).toEqual(["cozeni_customer"]);
  });
});
