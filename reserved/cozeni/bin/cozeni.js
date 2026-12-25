#!/usr/bin/env node
// 名前の乗っ取りを防ぐための予約パッケージ。CLI の処理は中継しない（SDK をプロジェクトに入れて使う前提）。
console.error(
  [
    'Kuzila（旧 Cozeni）の SDK がこのプロジェクトに入っていません。', // brand-keep: 旧名で探した人に新名を知らせる
    '導入は `npx @nulogic/kuzila-sdk init --creator <cre_…> --json` から始めてください。',
    'The Kuzila (formerly Cozeni) SDK is not installed in this project. Start with `npx @nulogic/kuzila-sdk init`.', // brand-keep: 旧名で探した人に新名を知らせる
  ].join('\n'),
);
process.exit(1);
