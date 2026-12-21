// Kuzila への移行で、旧名「Cozeni」と旧ドメインの出現を台帳と照合する（scripts/brand-ledger.json）。
//
// リポジトリの追跡ファイル（git ls-files）を全件数え、ファイルごとの domain・legacy・display の件数を
// scripts/brand-ledger.json と比べる。1件でも食い違えば失敗にする。
// 置き換えを進めたら台帳を作り直してコミットする。台帳の差分がそのまま「何を移行したか」の記録になる。
// ident（識別子の一部）は据え置きが原則で、通常の開発でも増減するので台帳とは照合しない。
// 代わりに、導入済みサイトが使う識別子（KEEP_TOKENS）がリポジトリから消えていないかを見る。
//
//   bun run check:brand            ステージした中身を台帳と照合する（.githooks の pre-commit から呼ぶ）
//   bun run check:brand --ref <sha> そのコミットの中身を照合する（.githooks の pre-push から呼ぶ）
//   bun run brand:ledger           台帳を作り直す
//   bun run brand:report           領域・分類ごとの残数を出す
//   bun run brand:report --final   切替後に残してはいけない出現があれば失敗にする（切替前ゲート）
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
// 直前が英数字のもの（useCozeni など）は別の語の一部なので数えない。
// 正規表現でエスケープしたドメイン（cozeni\\.net）も拾えるよう、語の中に \\ を含める。
const TOKEN = /(?<![A-Za-z0-9])cozeni[\w.\\-]*|コゼニ/gi;
const DOMAIN = /cozeni\\?\.(?:net|jp)(?![\w-])/i;
const KEEP_MARKER = /brand-keep:\s*\S/;

/**
 * 変えると導入済みサイト・続いているサブスク・発行済みキー・利用者のコードが壊れる識別子。
 * Cookie とクエリは API（cozeni リポジトリ）と揃える。環境変数と公開の型名は利用者のコードと設定に書かれている。
 */
export const KEEP_TOKENS = [
  "cozeni_customer",
  "cozeni_handoff",
  "cozeni_error",
  "cozeni_code",
  "cozeni_portal_code",
  "cozeni_sk_",
  "cozeni_sk_sandbox_",
  "COZENI_API_KEY",
  "COZENI_ENVIRONMENT",
  "COZENI_API_ORIGIN",
  "COZENI_SITE_ORIGIN",
  "CozeniError",
];

export const LEDGER_PATH = "scripts/brand-ledger.json";

export function classifyToken(token: string, line: string): Category {
  const keep = KEEP_MARKER.test(line);
  if (DOMAIN.test(token)) return keep ? "legacy" : "domain";
  if (token === "Cozeni" || token === "COZENI" || token === "コゼニ")
    return keep ? "legacy" : "display";
  return "ident";
}

export function countBrand(text: string): Counts {
  const counts: Counts = {};
  for (const line of text.split("\n")) {
    for (const match of line.matchAll(TOKEN)) {
      const token = match[0].replace(/[.\\-]+$/, "");
      const category = classifyToken(token, line);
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
    /^tests\//.test(path) ||
    /^reserved\//.test(path)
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

/** リポジトリのどこにも出てこない据え置き識別子。一括置換で消したときに見つける。 */
export function findMissingKeepTokens(texts: string[]): string[] {
  return KEEP_TOKENS.filter(
    (token) => !texts.some((text) => text.includes(token)),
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
    maxBuffer: 64 * 1024 * 1024,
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

function readSource(source: Source, file: string): string | undefined {
  try {
    if (source.kind === "worktree")
      return readFileSync(join(root, file), "utf8");
    const spec = source.kind === "index" ? `:${file}` : `${source.ref}:${file}`;
    return git(["show", spec]);
  } catch {
    return undefined; // 追跡中だが作業ツリーやステージから消したファイル
  }
}

function scanRepository(source: Source): {
  counts: CountsByFile;
  keepSources: string[];
} {
  const counts: CountsByFile = {};
  // 据え置き識別子の確認は、動くコード（user・config）だけを見る。この一覧そのものやテスト・文書に
  // 名前が残っていても、導入済みサイトとの互換は保てないため。
  const keepSources: string[] = [];
  for (const file of listFiles(source)) {
    if (!isScannable(file)) continue;
    const text = readSource(source, file);
    if (text === undefined) continue;
    const fileCounts = countBrand(text);
    if (Object.keys(fileCounts).length > 0) counts[file] = fileCounts;
    if (areaOf(file) !== "internal" && !file.startsWith("scripts/check-brand"))
      keepSources.push(text);
  }
  return { counts, keepSources };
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

function main(args: string[]) {
  const refIndex = args.indexOf("--ref");
  // 照合は、コミットされる中身（既定はステージ）か、push するコミット（--ref）で行う。
  // 一部だけステージしたときや、台帳の作り直しをステージし忘れたときも食い違いを止めるため。
  const source: Source =
    args.includes("--write") || args.includes("--report")
      ? { kind: "worktree" }
      : refIndex >= 0 && args[refIndex + 1]
        ? { kind: "ref", ref: args[refIndex + 1] as string }
        : { kind: "index" };
  const { counts: actual, keepSources } = scanRepository(source);

  if (args.includes("--write")) {
    writeLedger(actual);
    console.log(`${LEDGER_PATH} を更新しました。`);
    printSummary(actual);
    return 0;
  }

  if (args.includes("--report")) {
    printSummary(actual);
    if (!args.includes("--final")) return 0;
    const blockers = findFinalBlockers(actual);
    if (blockers.length === 0) {
      console.log("切替後に残してはいけない出現はありません。");
      return 0;
    }
    console.error(
      `\n切替後に残してはいけない出現が ${blockers.length} ファイルにあります。`,
    );
    for (const b of blockers)
      console.error(`  ${b.file}\t${b.category}\t${b.count}`);
    return 1;
  }

  let failed = false;
  const missing = findMissingKeepTokens(keepSources);
  if (missing.length > 0) {
    failed = true;
    console.error(
      `据え置くべき識別子がコードから消えています: ${missing.join("、")}` +
        "\n導入済みサイト・続いているサブスク・発行済みキーが壊れます（scripts/check-brand.ts の KEEP_TOKENS）。\n",
    );
  }

  const diffs = diffLedger(readLedger(source), actual);
  if (diffs.length === 0) return failed ? 1 : 0;

  const increased = diffs.filter((d) => d.after > d.before);
  console.error(
    "旧名・旧ドメインの出現が台帳と食い違っています（scripts/brand-ledger.json）。",
  );
  for (const d of diffs)
    console.error(`  ${d.file}\t${d.category}\t${d.before} → ${d.after}`);
  if (increased.length > 0)
    console.error(
      "\n旧名・旧ドメインが増えています。新しく書くなら Kuzila / kuzila.jp を使ってください。" +
        "\n残す必要がある旧ドメインは、同じ行に `brand-keep: 理由` を書きます。",
    );
  console.error(
    "\n意図した変更なら `bun run brand:ledger` で台帳を作り直し、一緒にコミットしてください。",
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(main(process.argv.slice(2)));
}
