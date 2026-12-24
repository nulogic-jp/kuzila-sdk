// `init` で、旧名の skill（cozeni-setup）を片付ける。
// 公開した版のままのフォルダだけを消し、利用者が手を加えたものは残して知らせる。
import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { checkInsideRoot, checkTarget } from "./skill-path.js";

export const LEGACY_SKILL = "cozeni-setup";

/**
 * @nulogic/cozeni-sdk の公開済みの版が持つ skills/cozeni-setup の skillTreeHash。 // brand-keep: 旧パッケージ名の skill の照合
 * 旧パッケージにもう一度版を出したら、ここに足す。
 */
export const PUBLISHED_SKILL_HASHES: ReadonlySet<string> = new Set([
  // 0.1.0
  "2a262036fe48f0c52502ee5f2b8734bb7a0e194054f4fcc71326f6f670450530",
  // 0.3.0
  "1fcfa3a2adfe03efc4dfc0451b458e6beaab0f3bc189ee6f0eedb966ea95b6c1",
  // 0.4.0
  "fca8b6f5a0753abaa4ca66b39271c044762f6b9fd239625021f79413c659d009",
  // 0.5.0
  "828b74326e2c754483c8788c8d855f4028a059900d98eb902491c32812c3feff",
  // 0.5.1
  "a154c4eff94f9c92fec7710ec756dc6266766a1dc21141cb7fe802614b2c630c",
  // 0.6.0・0.6.1
  "83bc71c1b7207890029c55da9a76d7221d8868100356ffcd87f74c09503dcc4d",
  // 0.6.2
  "8e7cdbb55c9aa3ce102c3d23f433fe4d4de0b01daf6b7b3145986d20c65d9e2e",
  // 0.6.3・0.6.4
  "59625887c466e895e551d508abe72baa42e6bfe8e6e6f9f5cc18a1e01ef83389",
  // 0.6.5
  "e2571b29968c839674e37a2da9ead97fe413c7b635372afaf88d73ded99beb0f",
  // 0.6.6
  "da7ff147d9ff6eefcbcb32b3a7abf6f28e7f4963abc3f56a75dfec1265294f9e",
  // 0.7.0
  "458e7fa10bf1c86d47fcc8c24da9c407dc8049f16920b3d3d6cd8bc0cc4adb74",
  // 0.8.0
  "bac269f6ae5a6c38e652f04cf8359fa1006a5beba17d1e6bf7b1e0fbe1f487f3",
  // 0.9.0
  "abdc4dbca228300bc09a62153829ec000fb153e289850ad609782d734b1b4a09",
]);

/** パスの昇順に「パス\0内容の sha256」を連ねた sha256。改行の CRLF と LF は区別しない。 */
export function skillTreeHash(tree: Map<string, Buffer>): string {
  const lines = [...tree.keys()].sort().map((path) => {
    const content = (tree.get(path) as Buffer)
      .toString("latin1")
      .replaceAll("\r\n", "\n");
    const digest = createHash("sha256").update(content, "latin1").digest("hex");
    return `${path}\0${digest}\n`;
  });
  return createHash("sha256").update(lines.join("")).digest("hex");
}

export interface LegacySkill {
  path: string;
  status: "removed" | "kept";
  reason?: "modified" | "symlink" | "unreadable" | "remove_failed";
}

/** 公開した版のままか。リンクなどの特殊なファイルや空のフォルダがあれば、変更ありとする。 */
async function judge(
  directory: string,
): Promise<"published" | "modified" | "unreadable"> {
  const tree = new Map<string, Buffer>();
  async function walk(path: string, prefix: string): Promise<boolean> {
    const entries = await readdir(path, { withFileTypes: true });
    if (entries.length === 0) return false;
    for (const entry of entries) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const child = join(path, entry.name);
      if (entry.isDirectory()) {
        if (!(await walk(child, name))) return false;
      } else if (entry.isFile()) tree.set(name, await readFile(child));
      else return false;
    }
    return true;
  }
  try {
    if (!(await walk(directory, ""))) return "modified";
  } catch {
    return "unreadable";
  }
  return PUBLISHED_SKILL_HASHES.has(skillTreeHash(tree))
    ? "published"
    : "modified";
}

/** 旧フォルダが無ければ undefined。失敗しても init は止めないため、例外を投げない。 */
async function cleanOne(
  root: string,
  path: string,
): Promise<LegacySkill | undefined> {
  const target = join(root, ...path.split("/"));
  const kept = (reason: LegacySkill["reason"], at = path): LegacySkill => ({
    path: at,
    status: "kept",
    reason,
  });
  try {
    const stats = await lstat(target);
    if (stats.isSymbolicLink()) return kept("symlink");
    if (!stats.isDirectory()) return kept("modified");
    await checkTarget(root, path);
    await checkInsideRoot(root, dirname(target), path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? undefined : kept("unreadable");
  }
  const first = await judge(target);
  if (first !== "published") return kept(first);

  // 判定と削除の間の書き換えに備え、名前を変えてから同じ判定をもう一度かける。
  const name = `.${LEGACY_SKILL}-${randomUUID()}.old`;
  const moved = join(dirname(target), name);
  try {
    await rename(target, moved);
  } catch {
    return kept("remove_failed");
  }
  const second = await judge(moved);
  if (second === "published") {
    try {
      await rm(moved, { recursive: true });
      return { path, status: "removed" };
    } catch {
      // 下で元の名前へ戻す。
    }
  }
  const reason = second === "published" ? "remove_failed" : second;
  try {
    await rename(moved, target);
  } catch {
    // 戻せなければ、残っている場所を知らせる。
    return kept(reason, posix.join(posix.dirname(path), name));
  }
  return kept(reason);
}

/** 新しい skill を置いた場所の隣にある、旧名の skill だけを見る。 */
export async function cleanLegacySkills(
  root: string,
  targets: string[],
): Promise<LegacySkill[]> {
  const results: LegacySkill[] = [];
  for (const target of targets) {
    const path = posix.join(posix.dirname(target), LEGACY_SKILL);
    const result = await cleanOne(root, path);
    if (result) results.push(result);
  }
  return results;
}
