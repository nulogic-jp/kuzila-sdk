// 案内に出すCLIの呼び出し名。
// init以降はSDKがプロジェクトの依存に入っている前提で、binの `kuzila` を呼ぶ。
// 入っていない場所では、npxはNulogicが取得した予約パッケージ `kuzila` を取得し、それは案内を出して終了する（reserved/kuzila）。
// 旧名の bin `cozeni` も同じ実体を指す（導入済みサイトの skill や手順が `npx cozeni` を呼ぶため）。
export const CLI = "npx kuzila";
// initはSDKを入れる前に打つため、スコープ付きの名前で呼ぶ。
export const INIT_CLI = "npx @nulogic/kuzila-sdk";
