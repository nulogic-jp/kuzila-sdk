import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configDirectory, createStore } from "../src/cli/store.js";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "cozeni-cli-store-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});
const mode = async (path: string) => (await lstat(path)).mode & 0o777;

describe("保存先の決定", () => {
  it("XDG_CONFIG_HOMEの下のkuzilaを使う", () => {
    expect(configDirectory({ XDG_CONFIG_HOME: "/x/config", HOME: "/h" })).toBe(
      "/x/config/kuzila",
    );
  });
  it("XDG_CONFIG_HOMEが無い・相対パスなら~/.config/kuzilaを使う", () => {
    expect(configDirectory({ HOME: "/h" })).toBe("/h/.config/kuzila");
    expect(configDirectory({ XDG_CONFIG_HOME: "rel", HOME: "/h" })).toBe(
      "/h/.config/kuzila",
    );
  });
});

describe("認証情報の保存", () => {
  it("ディレクトリ0700・ファイル0600で書き、読み戻せる", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await store.saveCredential("production", {
      api_origin: "https://api.kuzila.jp",
      app_origin: "https://kuzila.jp",
      api_key: "k",
      key_id: "key_1",
      creator_id: "crt_1",
      environment: "production",
      expires_at: "2026-10-25T00:00:00.000Z",
    });
    expect(await mode(join(home, "kuzila"))).toBe(0o700);
    expect(await mode(join(home, "kuzila", "credentials.json"))).toBe(0o600);
    expect((await store.loadCredential("production"))?.key_id).toBe("key_1");
    expect(await store.loadCredential("other")).toBeUndefined();
    // 一時ファイルを残さない。
    expect(await readdir(join(home, "kuzila"))).toEqual(["credentials.json"]);
  });
  it("プロファイルごとに持ち、削除しても他のプロファイルを残す", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    const base = {
      api_origin: "http://localhost:8787",
      app_origin: "http://localhost:5173",
      api_key: "k",
      key_id: "key_a",
      creator_id: "crt_1",
      environment: "development",
      expires_at: "2026-10-25T00:00:00.000Z",
    };
    await store.saveCredential("dev", base);
    await store.saveCredential("dev2", { ...base, key_id: "key_b" });
    await store.removeCredential("dev");
    expect(await store.loadCredential("dev")).toBeUndefined();
    expect((await store.loadCredential("dev2"))?.key_id).toBe("key_b");
  });
  it("書き込みに失敗しても既存ファイルを壊さず一時ファイルを残さない", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await store.savePending("login-production", { a: 1 });
    await expect(
      store.savePending("login-production", { a: 10n }),
    ).rejects.toThrow();
    expect(await store.loadPending("login-production")).toEqual({ a: 1 });
    expect(await readdir(join(home, "kuzila", "pending"))).toEqual([
      "login-production.json",
    ]);
  });
});

describe("安全でない保存状態の拒否", () => {
  it("シンボリックリンクのファイルには書かず、読みもしない", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await mkdir(join(home, "kuzila"), { mode: 0o700 });
    const outside = join(home, "outside.json");
    await writeFile(outside, "{}", { mode: 0o600 });
    await symlink(outside, join(home, "kuzila", "credentials.json"));
    await expect(store.loadCredential("production")).rejects.toMatchObject({
      code: "insecure_storage",
    });
    await expect(
      store.saveCredential("production", {
        api_origin: "https://api.kuzila.jp",
        app_origin: "https://kuzila.jp",
        api_key: "k",
        key_id: "key_1",
        creator_id: "crt_1",
        environment: "production",
        expires_at: "2026-10-25T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ code: "insecure_storage" });
    expect(await readFile(outside, "utf8")).toBe("{}");
  });
  it("0600より広い権限のファイルを拒否する", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await store.savePending("login-production", { a: 1 });
    const path = join(home, "kuzila", "pending", "login-production.json");
    await chmod(path, 0o644);
    await expect(store.loadPending("login-production")).rejects.toMatchObject({
      code: "insecure_storage",
    });
    await expect(
      store.savePending("login-production", { a: 2 }),
    ).rejects.toMatchObject({ code: "insecure_storage" });
  });
  it("グループ・他者が読めるディレクトリを拒否する", async () => {
    await mkdir(join(home, "kuzila"), { mode: 0o755 });
    await chmod(join(home, "kuzila"), 0o755);
    const store = createStore({ XDG_CONFIG_HOME: home });
    await expect(store.loadCredential("production")).rejects.toMatchObject({
      code: "insecure_storage",
    });
  });
  it("シンボリックリンクのディレクトリを拒否する", async () => {
    const real = join(home, "real");
    await mkdir(real, { mode: 0o700 });
    await symlink(real, join(home, "kuzila"));
    const store = createStore({ XDG_CONFIG_HOME: home });
    await expect(store.savePending("x", {})).rejects.toMatchObject({
      code: "insecure_storage",
    });
  });
  it("壊れたJSONはinvalid_stateにする", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await store.savePending("x", {});
    await writeFile(join(home, "kuzila", "pending", "x.json"), "{", {
      mode: 0o600,
    });
    await expect(store.loadPending("x")).rejects.toMatchObject({
      code: "invalid_state",
    });
  });
  it("待ち状態の名前にパス区切りを受け付けない", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await expect(store.savePending("../x", {})).rejects.toThrow();
  });
});

describe("既定の設定（config.json）", () => {
  it("無ければ空の設定を返す", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    expect(await store.loadConfig()).toEqual({ version: 1, profiles: {} });
  });
  it("0700・0600で書き、一時ファイルを残さず、読み戻せる", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await store.saveConfig({
      version: 1,
      default_profile: "staging",
      profiles: {
        staging: {
          expected_creator_id: "cre_abc",
          api_origin: "https://api.staging.example",
          app_origin: "https://app.staging.example",
        },
      },
    });
    expect(store.configPath).toBe(join(home, "kuzila", "config.json"));
    expect(await mode(join(home, "kuzila"))).toBe(0o700);
    expect(await mode(join(home, "kuzila", "config.json"))).toBe(0o600);
    expect(await readdir(join(home, "kuzila"))).toEqual(["config.json"]);
    expect(
      (await store.loadConfig()).profiles.staging?.expected_creator_id,
    ).toBe("cre_abc");
  });
  it("形式が違えばinvalid_stateにする", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await mkdir(join(home, "kuzila"), { mode: 0o700 });
    await writeFile(
      join(home, "kuzila", "config.json"),
      JSON.stringify({ version: 1, default_profile: "../x", profiles: {} }),
      { mode: 0o600 },
    );
    await expect(store.loadConfig()).rejects.toMatchObject({
      code: "invalid_state",
    });
  });
  it("権限の広い設定ファイルは読まない", async () => {
    const store = createStore({ XDG_CONFIG_HOME: home });
    await store.saveConfig({ version: 1, profiles: {} });
    await chmod(join(home, "kuzila", "config.json"), 0o644);
    await expect(store.loadConfig()).rejects.toMatchObject({
      code: "insecure_storage",
    });
  });
});

describe("旧の保存先からの引っ越し", () => {
  const credential = {
    api_origin: "https://api.kuzila.jp",
    app_origin: "https://kuzila.jp",
    api_key: "k",
    key_id: "key_old",
    creator_id: "crt_1",
    environment: "production",
    expires_at: "2026-10-25T00:00:00.000Z",
  };
  const legacy = () => join(home, "cozeni");
  const current = () => join(home, "kuzila");
  async function writeLegacy() {
    await mkdir(legacy(), { mode: 0o700 });
    await writeFile(
      join(legacy(), "credentials.json"),
      JSON.stringify({ version: 1, profiles: { production: credential } }),
      { mode: 0o600 },
    );
  }

  it("読む前に rename で移し、旧のフォルダを残さない", async () => {
    await writeLegacy();
    const store = createStore({ XDG_CONFIG_HOME: home });
    expect((await store.loadCredential("production"))?.key_id).toBe("key_old");
    expect(await readdir(home)).toEqual(["kuzila"]);
    expect(store.credentialsPath).toBe(join(current(), "credentials.json"));
  });
  it.each([
    ["書く", (s: ReturnType<typeof createStore>) => s.savePending("x", {})],
    ["消す", (s: ReturnType<typeof createStore>) => s.removePending("x")],
  ])("%s操作の前にも移す", async (_, operate) => {
    await writeLegacy();
    await operate(createStore({ XDG_CONFIG_HOME: home }));
    expect(await readdir(home)).toEqual(["kuzila"]);
  });
  it("新しいフォルダがあれば旧は見ない・触らない", async () => {
    await writeLegacy();
    await mkdir(current(), { mode: 0o700 });
    const store = createStore({ XDG_CONFIG_HOME: home });
    expect(await store.loadCredential("production")).toBeUndefined();
    expect(await readdir(legacy())).toEqual(["credentials.json"]);
  });
  it("同時に実行しても両方が読める", async () => {
    await writeLegacy();
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        createStore({ XDG_CONFIG_HOME: home }).loadCredential("production"),
      ),
    );
    expect(results.map((r) => r?.key_id)).toEqual(Array(3).fill("key_old"));
  });
  it("旧のフォルダが安全でなければ、旧のパスを示して移さない", async () => {
    await writeLegacy();
    await chmod(legacy(), 0o755);
    await expect(
      createStore({ XDG_CONFIG_HOME: home }).loadCredential("production"),
    ).rejects.toMatchObject({
      code: "insecure_storage",
      message: expect.stringContaining(legacy()),
    });
    expect(await readdir(home)).toEqual(["cozeni"]);
  });
  it("旧のフォルダがシンボリックリンクなら移さない", async () => {
    await mkdir(join(home, "real"), { mode: 0o700 });
    await symlink(join(home, "real"), legacy());
    await expect(
      createStore({ XDG_CONFIG_HOME: home }).loadConfig(),
    ).rejects.toMatchObject({ code: "insecure_storage" });
    expect((await readdir(home)).sort()).toEqual(["cozeni", "real"]);
  });
  it("引っ越しを止めた実行は、旧の場所を読み書きして移さない", async () => {
    await writeLegacy();
    const store = createStore({ XDG_CONFIG_HOME: home });
    store.deferMigration();
    expect((await store.loadCredential("production"))?.key_id).toBe("key_old");
    await store.savePending("x", { a: 1 });
    expect(await readdir(home)).toEqual(["cozeni"]);
  });
});
