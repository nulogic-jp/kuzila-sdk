import { describe, expect, it } from "vitest";
import { forbiddenContent } from "../scripts/forbidden-content.mjs";

// このファイルもリポジトリの検査対象なので、禁止される文字列は組み立てて作る。
const owner = ["nulogic", "jp"].join("-");
const names = ["cozeni", "kuzila"]; // brand-keep: 旧名も止め続ける

function labels(text) {
  return forbiddenContent
    .filter(({ pattern }) => text.match(pattern) !== null)
    .map(({ label }) => label);
}

describe("公開してはいけないリポジトリ名の検査", () => {
  it.each(names)("%s の本体リポジトリの参照を止める", (name) => {
    for (const end of ["", ".git", "/issues/1", "#1", ")", ",", "。"]) {
      expect(labels(`${owner}/${name}${end}`)).toContain(
        "private本体リポジトリ参照",
      );
    }
  });

  it.each(names)("%s の移行元リポジトリの参照を止める", (name) => {
    expect(labels([name, "private", "sdk"].join("-"))).toContain(
      "移行元privateリポジトリ参照",
    );
  });

  it.each(names)("%s の公開リポジトリの参照は通す", (name) => {
    expect(labels(`https://github.com/${owner}/${name}-sdk.git`)).toEqual([]);
  });
});
