// 旧名の skill の削除のうち、実ファイルでは作れない場面（判定中の書き換え・削除の失敗）。
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanLegacySkills } from "../src/cli/legacy-skill.js";

const hooks = vi.hoisted(() => ({
  afterRename: undefined as ((to: string) => Promise<void>) | undefined,
  failRemove: false,
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    rename: async (from: string, to: string) => {
      await original.rename(from, to);
      const hook = hooks.afterRename;
      hooks.afterRename = undefined;
      await hook?.(to);
    },
    rm: async (...args: Parameters<typeof original.rm>) => {
      if (hooks.failRemove && String(args[0]).endsWith(".old"))
        throw new Error("EPERM");
      return original.rm(...args);
    },
  };
});

const fixture = new URL("./fixtures/legacy-skill-0.9.0/", import.meta.url)
  .pathname;
const targets = [".agents/skills/kuzila-setup"];
const oldPath = ".agents/skills/cozeni-setup";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "cozeni-legacy-"));
  await mkdir(join(root, ".agents/skills"), { recursive: true });
  await cp(fixture, join(root, oldPath), { recursive: true });
});
afterEach(async () => {
  hooks.afterRename = undefined;
  hooks.failRemove = false;
  await rm(root, { recursive: true, force: true });
});

const left = () => readdir(join(root, ".agents/skills"));

describe("cleanLegacySkills", () => {
  it("判定と削除の間に書き換えられたら、元の名前へ戻して残す", async () => {
    hooks.afterRename = (to) => writeFile(join(to, "SKILL.md"), "書き換え");
    expect(await cleanLegacySkills(root, targets)).toEqual([
      { path: oldPath, status: "kept", reason: "modified" },
    ]);
    expect(await left()).toEqual(["cozeni-setup"]);
    expect(await readFile(join(root, oldPath, "SKILL.md"), "utf8")).toBe(
      "書き換え",
    );
  });
  it("削除に失敗したら、元の名前へ戻して残す", async () => {
    hooks.failRemove = true;
    expect(await cleanLegacySkills(root, targets)).toEqual([
      { path: oldPath, status: "kept", reason: "remove_failed" },
    ]);
    expect(await left()).toEqual(["cozeni-setup"]);
  });
});
