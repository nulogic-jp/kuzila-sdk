# AGENTS.md

このリポジトリで作業する AI エージェントと開発者向けの決まり。言語は日本語（技術用語とコード識別子は原語）。
公開リポジトリなので、公開していない情報を書かない（`bun run test:repository` が確かめる）。

## 変えるときの決まり

公開API・環境変数・CLI のコマンドや出力・保存先を変えたら、次を同じ作業で行う。

1. 開発者ドキュメント（docs.kuzila.jp。別リポジトリ）の PR も作る
2. README と skill（`skills/kuzila-setup/`）を同じ PR で直す
3. 出す順番は、SDK の npm 公開 → ドキュメントの PR のマージ

旧名は消さない。旧名を使う導入済みのサイトが、SDK を上げるだけで動くようにする。
旧名の説明は `MIGRATION.md` に書き、README には書かない。

## 検査

```sh
bun run check
```
