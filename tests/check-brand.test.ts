import { describe, expect, it } from "vitest";
import {
  areaOf,
  countBrand,
  diffLedger,
  findFinalBlockers,
  findIncreases,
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
      "skills/kuzila-setup/SKILL.md",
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
  const special: Record<string, { file: string; text: string }> = {
    "保存先のディレクトリ名 cozeni": {
      file: "src/cli/store.ts",
      text: 'return join(base, "cozeni");',
    },
    "旧名のコマンド cozeni": {
      file: "package.json",
      text: '"bin": { "cozeni": "dist/cli/main.js" }',
    },
  };
  special.cozeni_sk_ = {
    file: "src/cli/api.ts",
    text: "/^cozeni_sk_[0-9a-f]{64}$/",
  };
  special.cozeni_sk_sandbox_ = {
    file: "src/cli/api.ts",
    text: "/^cozeni_sk_sandbox_[0-9a-f]{64}$/",
  };
  const all = KEEP_TOKENS.map(
    (name) =>
      special[name] ?? {
        file: "src/a.ts",
        text: `const x = "${name}";`,
      },
  );

  it("CLIの保存先のディレクトリ名を変えたら見つける", () => {
    expect(
      findMissingKeepTokens([
        ...all.filter((s) => s.file !== "src/cli/store.ts"),
        { file: "src/cli/store.ts", text: 'return join(base, "kuzila");' },
      ]),
    ).toEqual(["保存先のディレクトリ名 cozeni"]);
  });

  it("一括置換で消えた据え置き識別子を見つける", () => {
    expect(
      findMissingKeepTokens(
        all.filter((s) => !s.text.includes('"cozeni_customer"')),
      ),
    ).toEqual(["cozeni_customer"]);
  });

  it("本番の接頭辞 cozeni_sk_ は cozeni_sk_sandbox_ と区別して探す", () => {
    expect(
      findMissingKeepTokens(
        all.filter((s) => !s.text.startsWith("/^cozeni_sk_[")),
      ),
    ).toEqual(["cozeni_sk_"]);
  });

  it.each(["cozeni_sk_", "cozeni_sk_sandbox_"])(
    "%s がキーの判定（src/cli/api.ts）から消えたら、他のコードに残っていても見つける",
    (name) => {
      expect(
        findMissingKeepTokens([
          ...all.filter((s) => s !== special[name]),
          { file: "src/a.ts", text: special[name]?.text ?? "" },
          { file: "src/cli/api.ts", text: `// ${name} のキーも判定する` },
        ]),
      ).toEqual([name]);
    },
  );

  it("README・SKILL（Markdown）やテストに残っていても合格にしない", () => {
    expect(
      findMissingKeepTokens([
        ...all.filter((s) => !s.text.includes('"CozeniError"')),
        { file: "README.md", text: "CozeniError" },
      ]),
    ).toEqual([]);
  });
});

describe("countBrand のスコープ付きの名前と組み立てたドメイン", () => {
  it("@cozeni/xxx は ident、旧ドメインのメールアドレスは domain", () => {
    expect(countBrand('import x from "@cozeni/db";')).toEqual({ ident: 1 });
    expect(countBrand(["support", "cozeni.net"].join("@"))).toEqual({
      domain: 1,
    });
  });

  it('+ や ${} でつないだ "cozeni" は display に数える', () => {
    expect(countBrand('const host = "cozeni" + ".net";')).toEqual({
      display: 1,
    });
    expect(countBrand('const dir = join(base, "cozeni");')).toEqual({
      ident: 1,
    });
  });
});

describe("findIncreases", () => {
  it("台帳を作り直しても、基準から増えた配布物と設定の旧名・旧ドメインを返す", () => {
    expect(
      findIncreases(
        { "README.md": { display: 1 } },
        {
          "README.md": { display: 2 },
          "tests/a.test.ts": { domain: 3 },
          "scripts/check-brand.ts": { display: 9 },
        },
      ),
    ).toEqual([
      { file: "README.md", category: "display", before: 1, after: 2 },
    ]);
  });
});

describe("countBrand の表記ゆれ", () => {
  it("全角・半角カナ・小文字の単独語・二重エスケープも数え、引用した 'cozeni' は識別子", () => {
    expect(countBrand("ＣＯＺＥＮＩ と ｺｾﾞﾆ と npx cozeni")).toEqual({
      display: 3,
    });
    expect(countBrand('"checkout\\\\.cozeni\\\\.net"')).toEqual({ domain: 1 });
    expect(countBrand("const name = 'cozeni';")).toEqual({ ident: 1 });
  });

  it("理由が4文字未満の brand-keep は印にしない", () => {
    expect(countBrand("api.cozeni.net // brand-keep: x")).toEqual({
      domain: 1,
    });
  });
});
