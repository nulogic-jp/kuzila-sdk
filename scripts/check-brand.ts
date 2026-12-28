// Kuzila への移行で、旧名「Cozeni」と旧ドメインの出現を台帳と照合する（scripts/brand-ledger.json）。
//
// リポジトリの追跡ファイル（git ls-files）を全件数え、ファイルごとの domain・legacy・display の件数を
// scripts/brand-ledger.json と比べる。1件でも食い違えば失敗にする。
// 置き換えを進めたら台帳を作り直してコミットする。台帳の差分がそのまま「何を移行したか」の記録になる。
// ident（識別子の一部）は据え置きが原則で、通常の開発でも増減するので台帳とは照合しない。
// 代わりに、導入済みサイトが使う識別子（KEEP_TOKENS）がリポジトリから消えていないかを見る。
//
//   bun run check:brand --base HEAD            ステージした中身を台帳と照合し、HEAD から増えた旧名も止める（pre-commit）
//   bun run check:brand --ref <sha> --base <sha> push するコミットを照合し、push 先から増えた旧名も止める（pre-push）
//   bun run brand:ledger           台帳を作り直す
//   bun run brand:report           領域・分類ごとの残数を出す
//   bun run brand:report --final [--ref <sha>]  切替前ゲート。デプロイするコミットを --ref で渡す。
//                                  台帳・据え置きの名前も確かめ、切替後に残してはいけない出現があれば失敗にする
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * domain: 旧ドメイン（cozeni.net / cozeni.jp。正規表現でエスケープした形も含む）。切替で置き換える // brand-keep: 分類の説明
 * legacy: 旧ドメインと表示名のうち、同じ行に `brand-keep: 理由` を書いて意図的に残すもの（旧SDKの照合先など）
 * display: 単語としての「Cozeni」「COZENI」と、カタカナの「コゼニ」。画面・メール・文書の表示名
 * ident: 識別子の一部（cozeni_customer・CozeniError・COZENI_API_KEY・cozeni-sdk など）。原則据え置き
 */
export type Category = "domain" | "legacy" | "display" | "ident";
export type Counts = Partial<Record<Category, number>>;
export type CountsByFile = Record<string, Counts>;
export type Area = "user" | "config" | "internal";

const CATEGORIES: Category[] = ["domain", "legacy", "display", "ident"];
/** 台帳と照合する分類。ident は照合しない。 */
const GATED: Category[] = ["domain", "legacy", "display"];
// 行は NFKC で正規化してから数える（全角の ＣＯＺＥＮＩ・半角の ｺｾﾞﾆ も拾う）。
// 直前が英数字のもの（useCozeni など）は別の語の一部なので数えない。
// 正規表現でエスケープしたドメイン（cozeni\\.net、二重エスケープも）も拾えるよう、語の中に \\ を含める。
const TOKEN = /(?<![A-Za-z0-9])cozeni[\w.\\-]*|コゼニ/gi;
const DOMAIN = /cozeni(?:\\)*\.(?:net|jp)(?![\w-])/i;
/** 残す印。理由を4文字以上書いたものだけを印とみなす。印はその行の出現すべてに効く。 */
const KEEP_MARKER = /brand-keep:\s*\S.{3,}/;

/**
 * 変えると導入済みサイト・続いているサブスク・発行済みキー・利用者のコードと設定が壊れるもの
 * （このリポジトリの KEEP_RULES）。動くコードの中で、語として出てくることを確かめる
 * （部分一致だと cozeni_sk_ が cozeni_sk_sandbox_ に当たって、本番の接頭辞を消しても通ってしまう）。
 */
export type KeepRule = { name: string; pattern: RegExp; file?: string };
const word = (name: string): KeepRule => ({
  name,
  pattern: new RegExp(
    `(?<![\\w@/-])${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![\\w-])`,
  ),
});
export const KEEP_RULES: KeepRule[] = [
  // Cookie とクエリの旧名。導入済みサイトと API が使うので、読み続ける。
  word("cozeni_customer"),
  word("cozeni_handoff"),
  word("cozeni_error"),
  word("cozeni_code"),
  word("cozeni_portal_code"),
  // 発行済みのキーを判定する場所で確かめる。コメントやほかのコードに残っていても互換は保てないので、正規表現そのものを探す。
  {
    name: "cozeni_sk_",
    pattern: /\^cozeni_sk_\[/,
    file: "src/cli/api.ts",
  },
  {
    name: "cozeni_sk_sandbox_",
    pattern: /\^cozeni_sk_sandbox_\[/,
    file: "src/cli/api.ts",
  },
  // 旧名の環境変数の予備と、公開名の別名。利用者のコードと設定に書かれているので、srcに残す。
  ...[
    "COZENI_API_KEY",
    "COZENI_ENVIRONMENT",
    "COZENI_API_ORIGIN",
    "COZENI_SITE_ORIGIN",
    "NEXT_PUBLIC_COZENI_API_KEY",
  ].map((name) => ({
    name: `旧名の予備 ${name}`,
    pattern: new RegExp(`process\\.env\\.${name}(?![\\w])`),
    file: "src/next.ts",
  })),
  ...["COZENI_API_KEY", "COZENI_API_ORIGIN"].map((name) => ({
    name: `CLIの旧名の予備 ${name}`,
    pattern: new RegExp(`"${name}"`),
    file: "src/cli/environment.ts",
  })),
  {
    name: "別名 CozeniError（値）",
    pattern: /export const CozeniError = KuzilaError;/,
    file: "src/transport.ts",
  },
  {
    name: "別名 CozeniError（型）",
    pattern: /export type CozeniError = KuzilaError;/,
    file: "src/transport.ts",
  },
  ...[
    ["cozeniProxy", "kuzilaProxy"],
    ["handleCozeniHandoff", "handleKuzilaHandoff"],
    ["clearCozeniHandoff", "clearKuzilaHandoff"],
  ].map(([old, current]) => ({
    name: `別名 ${old}`,
    pattern: new RegExp(`export const ${old} = ${current};`),
    file: "src/next.ts",
  })),
  // 旧名のコマンド。導入済みサイトの skill や手順が `npx cozeni` を呼ぶため、新しいパッケージにも残す。
  {
    name: "旧名のコマンド cozeni",
    pattern: /"cozeni":\s*"dist\/cli\/main\.js"/,
    file: "package.json",
  },
  // CLIの旧の保存先。消すと引っ越せず、既存のログインと設定が失われる。
  {
    name: "旧の保存先のディレクトリ名 cozeni",
    pattern: /join\(base, "cozeni"\)/,
    file: "src/cli/store.ts",
  },
];
/** 互換のため名前だけ並べた一覧（README の表と揃える）。 */
export const KEEP_TOKENS = KEEP_RULES.map((rule) => rule.name);

export const LEDGER_PATH = "scripts/brand-ledger.json";

export function classifyToken(
  token: string,
  line: string,
  quoted = false,
): Category {
  const keep = KEEP_MARKER.test(line);
  if (DOMAIN.test(token)) return keep ? "legacy" : "domain";
  // 単独の cozeni は大小文字を問わず表示名（本文の「cozeni」、コマンド名など）。
  // ただし引用符で囲んだ小文字の 'cozeni' は保存済みの値（返金の起点など）なので識別子とみなす。
  if (token === "cozeni" && quoted) return "ident";
  if (token.toLowerCase() === "cozeni" || token === "コゼニ")
    return keep ? "legacy" : "display";
  return "ident";
}

export function countBrand(text: string): Counts {
  const counts: Counts = {};
  for (const raw of text.split("\n")) {
    const line = raw.normalize("NFKC");
    for (const match of line.matchAll(TOKEN)) {
      const token = match[0].replace(/[.\\-]+$/, "");
      const before = line[(match.index ?? 0) - 1];
      const after = line[(match.index ?? 0) + token.length];
      const start = match.index ?? 0;
      // 前後を + や ${} でつないだもの（"cozeni" + ".net" など）は、組み立てたドメインかもしれないので値とみなさない。
      const joined =
        /(?:\+|\$\{)\s*$/.test(line.slice(0, start - 1)) ||
        /^\s*(?:\+|\})/.test(line.slice(start + token.length + 1));
      const quoted =
        (before === "'" || before === '"') && after === before && !joined;
      // @cozeni/xxx のようなスコープ付きパッケージ名は識別子（旧ドメインのメールアドレスは domain のまま）。
      const scoped = before === "@" && after === "/";
      const category =
        scoped && !DOMAIN.test(token)
          ? "ident"
          : classifyToken(token, line, quoted);
      counts[category] = (counts[category] ?? 0) + 1;
    }
  }
  return counts;
}

const BINARY =
  /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm|mov|pdf|zip|tgz|gz)$/i;

export function isScannable(path: string): boolean {
  if (path === LEDGER_PATH) return false;
  if (
    /(^|\/)(bun\.lock|bun\.lockb|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(
      path,
    )
  )
    return false;
  return !BINARY.test(path);
}

// SDK は README・SKILL・導入例がそのまま npm で配られ、利用者と利用者のAIが読む。
const USER_PREFIXES = [
  "src/",
  "skills/",
  "examples/",
  "README.md",
  "SECURITY.md",
];

/** user: 利用者の目に触れる・配布物に入る / config: 動作を決める設定・CI・スクリプト / internal: テストと予約物 */
export function areaOf(path: string): Area {
  if (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) ||
    /^(tests|reserved)\//.test(path)
  )
    return "internal";
  if (USER_PREFIXES.some((prefix) => path.startsWith(prefix))) return "user";
  return "config";
}

export type LedgerDiff = {
  file: string;
  category: Category;
  before: number;
  after: number;
};

export function diffLedger(
  ledger: CountsByFile,
  actual: CountsByFile,
): LedgerDiff[] {
  const files = [
    ...new Set([...Object.keys(ledger), ...Object.keys(actual)]),
  ].sort();
  return files.flatMap((file) =>
    GATED.flatMap((category) => {
      const before = ledger[file]?.[category] ?? 0;
      const after = actual[file]?.[category] ?? 0;
      return before === after ? [] : [{ file, category, before, after }];
    }),
  );
}

export function summarize(counts: CountsByFile): Record<Area, Counts> {
  const result: Record<Area, Counts> = { user: {}, config: {}, internal: {} };
  for (const [file, fileCounts] of Object.entries(counts)) {
    const area = result[areaOf(file)];
    for (const category of CATEGORIES) {
      const n = fileCounts[category];
      if (n) area[category] = (area[category] ?? 0) + n;
    }
  }
  return result;
}

/** 切替後に残っていてはいけない出現。user と config の domain、user の display。 */
export function findFinalBlockers(
  counts: CountsByFile,
): { file: string; category: Category; count: number }[] {
  return Object.entries(counts).flatMap(([file, fileCounts]) => {
    const area = areaOf(file);
    const blocked: Category[] =
      area === "user"
        ? ["domain", "display"]
        : area === "config"
          ? ["domain"]
          : [];
    return blocked.flatMap((category) => {
      const count = fileCounts[category] ?? 0;
      return count > 0 ? [{ file, category, count }] : [];
    });
  });
}

/**
 * 動くコードのどこにも出てこない据え置きの名前。一括置換で消したときに見つける。
 * 文書（apps/docs や .md）にだけ残っていても、コードの互換は保てないので数えない。
 */
export function findMissingKeepTokens(
  sources: { file: string; text: string }[],
): string[] {
  return KEEP_RULES.filter(
    (rule) =>
      !sources.some(
        ({ file, text }) =>
          (rule.file === undefined || file === rule.file) &&
          rule.pattern.test(text),
      ),
  ).map((rule) => rule.name);
}

/** 動くコードとして据え置きの名前を探す対象か。 */
export function isKeepSource(file: string): boolean {
  return (
    areaOf(file) !== "internal" &&
    !file.startsWith("scripts/check-brand") &&
    !file.startsWith("apps/docs/") &&
    !/\.mdx?$/.test(file)
  );
}

/** 導入の手順と例。利用者と利用者のAIが読むので、新しい名前で書く。 */
const DOCUMENT_PREFIXES = ["skills/", "examples/", "SECURITY.md"];
/** 旧名の環境変数・公開名・保存先。Cookie・クエリ・キーの接頭辞は含めない。 */
const LEGACY_NAME =
  /COZENI_[A-Z]|CozeniError|cozeniProxy|(?:handle|clear)CozeniHandoff|(?:\.config|XDG_CONFIG_HOME)\/cozeni/;
/** README に書いてよい旧名は、変えられないURLのクエリとCookieの名前だけ。ほかは MIGRATION.md に書く。 */
const README_ALLOWED =
  /(?<![A-Za-z0-9])cozeni_(?:code|portal_code|customer|handoff|error)(?![A-Za-z0-9_])/g;

/** 説明に戻った旧名の行。README は brand-keep でも許さない。 */
export function findLegacyInDocuments(
  sources: { file: string; text: string }[],
): { file: string; line: number }[] {
  return sources.flatMap(({ file, text }) => {
    const readme = file === "README.md";
    if (!readme && !DOCUMENT_PREFIXES.some((prefix) => file.startsWith(prefix)))
      return [];
    return text.split("\n").flatMap((raw, index) => {
      const line = raw.normalize("NFKC");
      const stale = readme
        ? /cozeni|コゼニ/i.test(line.replace(README_ALLOWED, ""))
        : !KEEP_MARKER.test(line) && LEGACY_NAME.test(line);
      return stale ? [{ file, line: index + 1 }] : [];
    });
  });
}

/**
 * 基準（直前のコミットや push 先）から、利用者の目に触れるところ（user）と設定（config）の
 * domain・display が増えたファイル。台帳を作り直しても止める。残すなら brand-keep を付ける（legacy になる）。
 */
export function findIncreases(
  base: CountsByFile,
  actual: CountsByFile,
): LedgerDiff[] {
  return diffLedger(base, actual).filter(
    (d) =>
      d.after > d.before &&
      (d.category === "domain" || d.category === "display") &&
      areaOf(d.file) !== "internal" &&
      // 旧名からの移行を説明する文書
      d.file !== "MIGRATION.md" &&
      // この検査自身は旧名を説明するために書いている
      !d.file.startsWith("scripts/check-brand"),
  );
}

const root = join(import.meta.dirname, "..");

/**
 * 数える対象。index はコミットされる中身（ステージ済み）、ref はその時点のコミット、
 * worktree は作業ツリー（台帳の作り直しと残数の報告）。
 */
export type Source =
  | { kind: "index" }
  | { kind: "ref"; ref: string }
  | { kind: "worktree" };

function git(args: string[]): string {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(`git ${args[0]} に失敗しました: ${result.stderr}`);
  return result.stdout;
}

function listFiles(source: Source): string[] {
  const out =
    source.kind === "ref"
      ? git(["ls-tree", "-r", "-z", "--name-only", source.ref])
      : git(["ls-files", "-z"]);
  return out.split("\0").filter(Boolean).sort();
}

/**
 * ファイルの中身をまとめて読む。index と ref は git cat-file --batch の1回で読む
 * （ファイルごとに git show を起こすと数千ファイルで数分かかるため）。
 */
function readAll(source: Source, files: string[]): Map<string, string> {
  const result = new Map<string, string>();
  if (source.kind === "worktree") {
    for (const file of files) {
      try {
        result.set(file, readFileSync(join(root, file), "utf8"));
      } catch {
        // 追跡中だが作業ツリーで消したファイル
      }
    }
    return result;
  }
  const prefix = source.kind === "index" ? ":" : `${source.ref}:`;
  const batch = spawnSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input: files.map((file) => `${prefix}${file}`).join("\n") + "\n",
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (batch.status !== 0)
    throw new Error(`git cat-file に失敗しました: ${batch.stderr}`);
  const out = batch.stdout;
  let offset = 0;
  for (const file of files) {
    const newline = out.indexOf(10, offset);
    const header = out.subarray(offset, newline).toString("utf8");
    offset = newline + 1;
    if (header.endsWith(" missing")) continue; // ステージから消したファイル
    const size = Number(header.split(" ")[2]);
    result.set(file, out.subarray(offset, offset + size).toString("utf8"));
    offset += size + 1;
  }
  return result;
}

function readSource(source: Source, file: string): string | undefined {
  return readAll(source, [file]).get(file);
}

function scanRepository(source: Source): {
  counts: CountsByFile;
  keepSources: { file: string; text: string }[];
  documents: { file: string; text: string }[];
} {
  const counts: CountsByFile = {};
  const documents: { file: string; text: string }[] = [];
  // 据え置き識別子の確認は、動くコード（user・config）だけを見る。この一覧そのものやテスト・文書に
  // 名前が残っていても、導入済みサイトとの互換は保てないため。
  const keepSources: { file: string; text: string }[] = [];
  const files = listFiles(source).filter(isScannable);
  const texts = readAll(source, files);
  for (const file of files) {
    const text = texts.get(file);
    if (text === undefined) continue;
    const fileCounts = countBrand(text);
    if (Object.keys(fileCounts).length > 0) counts[file] = fileCounts;
    if (isKeepSource(file)) keepSources.push({ file, text });
    documents.push({ file, text });
  }
  return { counts, keepSources, documents };
}

function readLedger(source: Source): CountsByFile {
  try {
    return JSON.parse(readSource(source, LEDGER_PATH) ?? "{}").files ?? {};
  } catch {
    return {};
  }
}

function writeLedger(counts: CountsByFile) {
  const ordered = Object.fromEntries(
    Object.entries(counts)
      .filter(([, fileCounts]) => GATED.some((c) => fileCounts[c]))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([file, fileCounts]) => [
        file,
        Object.fromEntries(
          GATED.filter((c) => fileCounts[c]).map((c) => [c, fileCounts[c]]),
        ),
      ]),
  );
  writeFileSync(
    join(root, LEDGER_PATH),
    `${JSON.stringify({ generatedBy: "bun run brand:ledger", files: ordered }, null, 2)}\n`,
  );
}

function printSummary(counts: CountsByFile) {
  const summary = summarize(counts);
  console.log("領域\tdomain\tdisplay\tlegacy\tident");
  for (const area of ["user", "config", "internal"] as Area[]) {
    const s = summary[area];
    console.log(
      `${area}\t${s.domain ?? 0}\t${s.display ?? 0}\t${s.legacy ?? 0}\t${s.ident ?? 0}`,
    );
  }
}

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(args: string[]) {
  // 照合は、コミットされる中身（既定はステージ）か、push・デプロイするコミット（--ref）で行う。
  // 一部だけステージしたときや、台帳の作り直しをステージし忘れたときも食い違いを止めるため。
  // --write と、--ref の無い --report だけは作業ツリーを数える。
  // --final は切替前ゲートなので、未コミットの修正で通らないよう既定でも HEAD を数える。
  const ref =
    argValue(args, "--ref") ?? (args.includes("--final") ? "HEAD" : undefined);
  const base = argValue(args, "--base");
  const source: Source = ref
    ? { kind: "ref", ref }
    : args.includes("--write") || args.includes("--report")
      ? { kind: "worktree" }
      : { kind: "index" };
  const { counts: actual, keepSources, documents } = scanRepository(source);

  if (args.includes("--write")) {
    writeLedger(actual);
    console.log(`${LEDGER_PATH} を更新しました。`);
    printSummary(actual);
    return 0;
  }

  if (args.includes("--report")) {
    printSummary(actual);
    if (!args.includes("--final")) return 0;
  }

  let failed = false;
  const missing = findMissingKeepTokens(keepSources);
  if (missing.length > 0) {
    failed = true;
    console.error(
      `据え置くべき名前が動くコードから消えています: ${missing.join("、")}` +
        "\n導入済みサイト・続いているサブスク・発行済みキーが壊れます（scripts/check-brand.ts の KEEP_RULES）。\n",
    );
  }

  const stale = findLegacyInDocuments(documents);
  if (stale.length > 0) {
    failed = true;
    console.error("説明や導入例に旧名が戻っています。");
    for (const s of stale) console.error(`  ${s.file}:${s.line}`);
    console.error(
      "新しい名前で書くか、MIGRATION.md に書きます。skills と examples で残す必要があれば、同じ行に `brand-keep: 理由` を書きます。\n",
    );
  }

  // 基準から増えた旧名・旧ドメインは、台帳を作り直しても止める。
  if (base) {
    const increases = findIncreases(
      scanRepository({ kind: "ref", ref: base }).counts,
      actual,
    );
    if (increases.length > 0) {
      failed = true;
      console.error(
        "利用者の目に触れるところか設定で、旧名・旧ドメインが増えています。",
      );
      for (const d of increases)
        console.error(`  ${d.file}\t${d.category}\t${d.before} → ${d.after}`);
      console.error(
        "新しく書くなら Kuzila / kuzila.jp を使ってください。残す必要があれば、同じ行に `brand-keep: 理由` を書きます。\n",
      );
    }
  }

  const diffs = diffLedger(readLedger(source), actual);
  if (diffs.length > 0) {
    failed = true;
    console.error(
      "旧名・旧ドメインの出現が台帳と食い違っています（scripts/brand-ledger.json）。",
    );
    for (const d of diffs)
      console.error(`  ${d.file}\t${d.category}\t${d.before} → ${d.after}`);
    console.error(
      "意図した変更なら `bun run brand:ledger` で台帳を作り直し、一緒にコミットしてください。\n",
    );
  }

  if (args.includes("--final")) {
    const blockers = findFinalBlockers(actual);
    if (blockers.length > 0) {
      failed = true;
      console.error(
        `切替後に残してはいけない出現が ${blockers.length} 件あります。`,
      );
      for (const b of blockers)
        console.error(`  ${b.file}\t${b.category}\t${b.count}`);
    } else {
      console.log("切替後に残してはいけない出現はありません。");
    }
  }
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(main(process.argv.slice(2)));
}
