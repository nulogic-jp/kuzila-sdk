// 引っ越しの rename が失敗したときの扱い（実ファイルでは作れない失敗）。
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "../src/cli/store.js";

const hooks = vi.hoisted(() => ({ code: "EPERM" }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    rename: async () => {
      throw Object.assign(new Error(hooks.code), { code: hooks.code });
    },
  };
});

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kuzila-migration-"));
  await mkdir(join(home, "cozeni"), { mode: 0o700 });
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("引っ越しの失敗", () => {
  it.each(["EPERM", "EXDEV", "ENOENT"])(
    "%s で新しい場所が無ければ、旧と新のパスを示して止まる",
    async (code) => {
      hooks.code = code;
      await expect(
        createStore({ XDG_CONFIG_HOME: home }).loadConfig(),
      ).rejects.toMatchObject({
        code: "invalid_state",
        message: expect.stringContaining(join(home, "cozeni")),
        hint: expect.stringContaining(join(home, "kuzila")),
      });
      expect(await readdir(home)).toEqual(["cozeni"]);
    },
  );
});
