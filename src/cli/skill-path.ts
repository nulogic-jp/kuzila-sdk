// skill の置き場所が、プロジェクトの中の実ディレクトリであることの確認。
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { CliError } from "./errors.js";

function unsafePath(path: string, reason: string): CliError {
  return new CliError(
    "unsafe_path",
    `skill の置き場所 ${path} が安全ではないため、書き込みを中止しました（${reason}）。`,
    {
      hint: `${path} を確認し、シンボリックリンクなら通常のディレクトリに置き換えてから、同じコマンドを再実行してください。`,
    },
  );
}

/**
 * 配置先までの途中のディレクトリ（.agents・.agents/skills など）がシンボリックリンクや
 * ディレクトリ以外でないこと、実体がプロジェクトのルートの中にあることを確かめる。
 * 配置先そのもの（kuzila-setup）は置き換えの対象なので、ここでは見ない。
 */
export async function checkTarget(root: string, path: string): Promise<void> {
  const parts = path.split("/").slice(0, -1);
  for (let index = 1; index <= parts.length; index++) {
    const partial = parts.slice(0, index).join("/");
    let stats: Awaited<ReturnType<typeof lstat>>;
    try {
      stats = await lstat(join(root, ...parts.slice(0, index)));
    } catch {
      return; // ここから先はまだ無い（作る）。
    }
    if (stats.isSymbolicLink())
      throw unsafePath(partial, "シンボリックリンクです");
    if (!stats.isDirectory())
      throw unsafePath(partial, "ディレクトリではありません");
  }
}

export async function checkInsideRoot(
  root: string,
  directory: string,
  path: string,
): Promise<void> {
  const [realRoot, realDirectory] = await Promise.all([
    realpath(root),
    realpath(directory),
  ]);
  const inside = relative(realRoot, realDirectory);
  if (inside.startsWith("..") || isAbsolute(inside))
    throw unsafePath(path, "プロジェクトの外にあります");
}
