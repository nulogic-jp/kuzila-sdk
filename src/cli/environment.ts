// 実行元の判定。AIエージェントのシェルはコマンドの終了まで出力を返さないことが多いため、
// 対話（承認を待って止まる・確認プロンプト）を使わない判定に使う。

import { envNames, pickEnv } from "../transport.js";

// 名前は承認画面に「要求元」として表示される。秘密は含めない。
export function agentName(
  env: Record<string, string | undefined>,
): string | undefined {
  if (env.CLAUDECODE) return "Claude Code";
  if (env.CURSOR_AGENT) return "Cursor";
  if (Object.keys(env).some((key) => key.startsWith("CODEX_"))) return "Codex";
  if (env.GEMINI_CLI) return "Gemini CLI";
  return undefined;
}

export function clientName(env: Record<string, string | undefined>): string {
  return agentName(env) ?? (env.CI ? "CI" : "terminal");
}

/** TTYがあり、AIエージェントやCIの実行環境でなく、機械可読出力でもないとき対話する。 */
export function isInteractive(
  env: Record<string, string | undefined>,
  terminal: boolean,
  json: boolean,
): boolean {
  return terminal && !json && !agentName(env) && !env.CI;
}

// 環境変数は旧名（COZENI_）も読む。新しい名前が勝つ。
const LEGACY_VARIABLES = {
  API_KEY: "COZENI_API_KEY",
  API_ORIGIN: "COZENI_API_ORIGIN",
} as const;
type Variable = keyof typeof LEGACY_VARIABLES;

export function envValue(
  env: Record<string, string | undefined>,
  name: Variable,
): string | undefined {
  return pickEnv(env[`KUZILA_${name}`], env[LEGACY_VARIABLES[name]]);
}

/** 案内で名指しする名前（値が入っている側。両方なら両方）。 */
export function envName(
  env: Record<string, string | undefined>,
  name: Variable,
): string {
  return envNames(name, env[`KUZILA_${name}`], env[LEGACY_VARIABLES[name]]);
}
