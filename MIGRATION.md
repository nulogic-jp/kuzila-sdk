# 旧名の SDK から移る

Kuzila の旧名は Cozeni です。**旧名も期限なくそのまま動きます。** 0.9.0 と旧パッケージで動いているサイトは、SDKを上げるだけで、コードも環境変数も直さずに使えます。

## `@nulogic/cozeni-sdk` からの移行

パッケージ名は `@nulogic/kuzila-sdk` です。依存を入れ替え、import の `@nulogic/cozeni-sdk` を `@nulogic/kuzila-sdk` に置き換えてください。旧ドメインの値が残った設定も新ドメインとして読みます。

## 名前の対応

| 旧 | 新 |
|---|---|
| `COZENI_API_KEY` | `KUZILA_API_KEY` |
| `COZENI_ENVIRONMENT` | `KUZILA_ENVIRONMENT` |
| `COZENI_SITE_ORIGIN` | `KUZILA_SITE_ORIGIN` |
| `COZENI_API_ORIGIN` | `KUZILA_API_ORIGIN` |
| `cozeniProxy` | `kuzilaProxy` |
| `handleCozeniHandoff` | `handleKuzilaHandoff` |
| `clearCozeniHandoff` | `clearKuzilaHandoff` |
| `CozeniError` | `KuzilaError`（同じクラスなので、`instanceof` はどちらでも通る） |
| 保存先 `~/.config/cozeni/` | `~/.config/kuzila/` |
| APIキーの先頭 `cozeni_sk_`・`cozeni_sk_sandbox_` | `kuzila_sk_`・`kuzila_sk_sandbox_` |

- 環境変数は、新しい名前の値が空でなければそれを使い、そうでなければ旧名の値を使います。両方あれば新しい名前が勝ちます。`KUZILA_ENVIRONMENT` を外して本番へ切り替えるときは、`COZENI_ENVIRONMENT` が残っていないかも確かめてください。
- `err.name` の文字列でエラーを判定している場合だけ、値が `CozeniError` から `KuzilaError` に変わります。
- 発行済みの `cozeni_sk_`（サンドボックスは `cozeni_sk_sandbox_`）のキーは、有効期限内で失効していなければ使い続けられます。
- Cookie（`cozeni_customer`・`cozeni_handoff`・`cozeni_error`）とURLのクエリ（`cozeni_code`・`cozeni_portal_code`）の名前は変わりません。

## CLI と skill

- 旧名のコマンド `npx cozeni` も `npx kuzila` と同じように動きます。
- 新しい保存先が無ければ、最初の実行で旧の保存先を新しい保存先へ移します。旧版のCLIを同じパソコンで続けて使うと、旧版だけログインし直しになります。
- skillの名前は `cozeni-setup` から `kuzila-setup` に変わりました（旧名のskillの版の欄は `cozeni-sdk-version`）。`init` は、書き換えていない旧skillを消し、書き換えてあれば残して知らせます。残ったものは、必要な内容を `AGENTS.md` などへ移してからフォルダごと消してください。

## 0.3系からの移行

0.3系の書き方（`COZENI_PRODUCT_ID` などの環境変数、`requireEntitlement({ apiOrigin, productId, haltRedirect })`、`nextEntitlement()`、handoffのRoute Handler）はそのまま動きます。移行は必須ではありません。移行する場合は、handoffとCookie消去のルート、ページ内の `cozeni_code` の転送と印の処理を削除し、[README](README.md#nextjsの導入例) の `proxy.ts` と `requireEntitlement(productId)` に置き換えます。0.3系で使っていた商品登録helper（`skills/cozeni-setup/scripts/`）と `.cozeni/` の状態ファイルはCLIに置き換わりました。
