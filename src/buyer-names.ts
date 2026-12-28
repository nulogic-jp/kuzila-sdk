// 購入者のCookie・URLのクエリの名前と、読み取りの規則。公開APIではない。
// 旧名（cozeni_）は、導入済みのサイトがSDKを上げるだけで動くように読み続ける。

export const CUSTOMER_COOKIE = "kuzila_customer";
export const LEGACY_CUSTOMER_COOKIE = "cozeni_customer";
/**
 * 消去の印。新名を消すだけだと、旧名のCookieが残るブラウザは再び入場済みになる。
 * 消去を返す関数の戻り値は1つなので、旧名を消す代わりに、新名へこの値を旧名の寿命
 * （7日間）と同じだけ残して、旧名へ落とさないようにする。
 */
export const SIGNED_OUT = "signed_out";
export const HANDOFF_MARKS = ["kuzila_handoff", "cozeni_handoff"] as const;
export const HANDOFF_CODES = ["kuzila_code", "cozeni_code"] as const;
export const PORTAL_CODES = [
  "kuzila_portal_code",
  "cozeni_portal_code",
] as const;

/**
 * 購入者のトークンを選ぶ。新名があれば（不正でも）新名だけを見て、無ければ旧名を見る。
 * 同じ名前が複数あるとき、形式が合わないとき、消去の印のときはトークン無し。
 * `valuesOf` は、その名前のCookieの値をすべて返す。
 */
export function pickCustomerToken(
  valuesOf: (name: string) => string[],
): string | undefined {
  let values = valuesOf(CUSTOMER_COOKIE);
  if (values.length === 0) values = valuesOf(LEGACY_CUSTOMER_COOKIE);
  if (values.length !== 1) return;
  const token = values[0];
  return token && token !== SIGNED_OUT && /^[a-zA-Z0-9._-]{1,8192}$/.test(token)
    ? token
    : undefined;
}

/** URLにある入場コードをすべて返す（新旧の両方の名前）。 */
export function handoffCodes(url: URL): string[] {
  return HANDOFF_CODES.flatMap((name) => url.searchParams.getAll(name));
}
