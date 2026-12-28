// 環境変数の新しい名前（KUZILA_）と旧名（COZENI_）のCLI側の読み方。
import { describe, expect, it } from "vitest";
import { envName, envValue } from "../src/cli/environment.js";
import { childEnvironment } from "../src/cli/init.js";
import { CozeniError, KuzilaError } from "../src/index.js";

describe("envValue / envName", () => {
  it.each([
    [{ KUZILA_API_KEY: "n" }, "n", "KUZILA_API_KEY"],
    [{ COZENI_API_KEY: "o" }, "o", "COZENI_API_KEY"],
    [
      { KUZILA_API_KEY: "n", COZENI_API_KEY: "o" },
      "n",
      "KUZILA_API_KEY と COZENI_API_KEY",
    ],
    [{ KUZILA_API_KEY: " ", COZENI_API_KEY: "o" }, "o", "COZENI_API_KEY"],
    [{}, undefined, "KUZILA_API_KEY"],
  ])("%o", (env, value, name) => {
    expect(envValue(env, "API_KEY")).toBe(value);
    expect(envName(env, "API_KEY")).toBe(name);
  });
});

describe("childEnvironment", () => {
  it("KUZILA_とCOZENI_の両方を外す", () => {
    expect(
      childEnvironment({
        KUZILA_API_KEY: "a",
        COZENI_API_KEY: "b",
        kuzila_environment: "c",
        NPM_TOKEN: "t",
      }),
    ).toEqual({ NPM_TOKEN: "t" });
  });
});

describe("root export", () => {
  it("CozeniErrorはKuzilaErrorの別名", () => {
    expect(CozeniError).toBe(KuzilaError);
  });
});
