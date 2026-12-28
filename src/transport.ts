// SDK本体（./index.ts）とCLI（./cli/）が共有する送信処理。
// package.jsonのexportsに載せない内部モジュールで、公開APIは./index.tsだけが持つ。

export interface ClientOptions {
  /** 接続先のオリジン。省略すると environment の既知のオリジン（既定は本番）。 */
  apiOrigin?: string;
  /** 接続する環境。apiOrigin と両方指定したら、apiOrigin がこの環境のオリジンと一致しなければならない。 */
  environment?: Environment;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}
export interface ManagementClientOptions extends ClientOptions {
  apiKey: string;
}

const knownCodes = new Set([
  "invalid_input",
  "invalid_code",
  "unauthorized",
  "insufficient_scope",
  "terms_consent_required",
  "product_not_found",
  "checkout_link_not_found",
  "idempotency_conflict",
  "product_archived",
  "checkout_link_disabled",
  // 機能フラグの購入画面の作成。購入済み・販売の準備が未完了・サンドボックスで販売者以外のメール。
  "already_purchased",
  "creator_not_ready",
  "sandbox_recipient_not_allowed",
  // 商品画像のアップロード。5MB超（413）と、JPEG・PNG・WebP以外（415）。
  "image_too_large",
  "unsupported_image_type",
  "rate_limited",
  "internal",
  "unavailable",
  // 購入者ポータルへのリンク発行で、購入者のセッションが無い・無効。
  "no_session",
  "invalid_response",
  "network_error",
  "timeout",
  // 接続先が3xxを返した。APIキーを別の宛先へ送らないため追わずに止める。
  "unexpected_redirect",
  // CLIのデバイスコード方式（RFC 8628）のポーリング応答。
  "authorization_pending",
  "slow_down",
  "access_denied",
  "expired_token",
]);
export class KuzilaError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;
  constructor(
    code: string,
    status = 0,
    requestId?: string,
    retryAfterSeconds?: number,
  ) {
    super(
      "Kuzilaへの要求を完了できませんでした。codeとstatusを確認してください。",
    );
    this.name = "KuzilaError";
    this.code = knownCodes.has(code) ? code : "invalid_response";
    this.status = status;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
/** @deprecated KuzilaError を使ってください（同じクラスです）。 */
export const CozeniError = KuzilaError;
/** @deprecated KuzilaError を使ってください（同じ型です）。 */
export type CozeniError = KuzilaError;

/**
 * 環境変数の値を選ぶ。新しい名前の値が trim 後に空でなければそれ、そうでなければ旧名の値。
 * 両方あれば新しい名前が勝つ。どちらも空なら undefined。
 */
export function pickEnv(
  current: string | undefined,
  legacy: string | undefined,
): string | undefined {
  return current?.trim() || legacy?.trim() || undefined;
}

/**
 * 案内で名指しする環境変数の名前。値が入っている側の名前を出す。
 * 両方に入っていれば、片方だけ外しても直らないので両方を出す。どちらも無ければ新しい名前。
 */
export function envNames(
  name: string,
  current: string | undefined,
  legacy: string | undefined,
): string {
  const names = [
    ...(current?.trim() ? [`KUZILA_${name}`] : []),
    ...(legacy?.trim() ? [`COZENI_${name}`] : []),
  ];
  return names.join(" と ") || `KUZILA_${name}`;
}

function serverOnly() {
  if (typeof window !== "undefined") throw new KuzilaError("invalid_input");
}
export function isLoopback(url: URL): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
export function origin(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new KuzilaError("invalid_input");
  }
  if (
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && isLoopback(url))) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new KuzilaError("invalid_input");
  return url;
}
/** 環境ごとの既知のAPIオリジン。 */
export const API_ORIGINS = {
  production: "https://api.kuzila.jp",
  sandbox: "https://api-sandbox.kuzila.jp",
} as const;
export type Environment = keyof typeof API_ORIGINS;
/** 環境ごとの購入者面（購入・入場・購入者ポータル）のオリジン。管理画面とは別のホスト。 */
export const CHECKOUT_ORIGINS = {
  production: "https://checkout.kuzila.jp",
  sandbox: "https://checkout-sandbox.kuzila.jp",
} as const satisfies Record<Environment, string>;

/**
 * 旧ドメインのオリジンと、それに当たる新ドメインのオリジン。
 * 旧ドメインの値が残った設定（API_ORIGIN の環境変数）や、旧版のCLIが保存したログイン情報を
 * 新ドメインとして扱い、SDKを上げただけで止まらないようにする。旧ホストは移行期間も応答するが、新しい版は新ホストへ送る。
 */
const LEGACY_ORIGINS: Readonly<Record<string, string>> = {
  "https://api.cozeni.net": "https://api.kuzila.jp", // brand-keep: 旧ドメインの値を新ドメインへ読み替える
  "https://api-sandbox.cozeni.net": "https://api-sandbox.kuzila.jp", // brand-keep: 旧ドメインの値の読み替え
  "https://cozeni.net": "https://kuzila.jp", // brand-keep: 旧ドメインの値の読み替え
  "https://sandbox.cozeni.net": "https://sandbox.kuzila.jp", // brand-keep: 旧ドメインの値の読み替え
  "https://checkout.cozeni.net": "https://checkout.kuzila.jp", // brand-keep: 旧ドメインの値の読み替え
  "https://checkout-sandbox.cozeni.net": "https://checkout-sandbox.kuzila.jp", // brand-keep: 旧ドメインの値の読み替え
};

/** 旧ドメインのオリジンなら新ドメインのオリジンに読み替える。それ以外はそのまま返す。 */
export function canonicalOrigin(value: string): string {
  return Object.hasOwn(LEGACY_ORIGINS, value)
    ? (LEGACY_ORIGINS[value] as string)
    : value;
}

/**
 * 新ドメインのオリジンなら、それに当たる旧ドメインのオリジンを返す。それ以外はそのまま返す。
 * CLIの保存ファイルは旧版と共有するため、移行期間は旧ドメインの値で書き、旧版のCLIも同じログインを
 * 使えるようにする（旧版は接続先が旧ドメインと完全一致しないと止まる）。読むときは canonicalOrigin で新ドメインに戻す。
 */
export function legacyOrigin(value: string): string {
  for (const [legacy, current] of Object.entries(LEGACY_ORIGINS))
    if (current === value) return legacy;
  return value;
}

/**
 * 解決済みのAPIオリジンが既知の環境のものなら、その環境の購入者面のオリジンを返す。
 * 開発用の独自のオリジン（KUZILA_API_ORIGIN など）では分からないので undefined。
 */
export function knownCheckoutOrigin(apiOrigin: string): string | undefined {
  for (const environment of Object.keys(API_ORIGINS) as Environment[])
    if (API_ORIGINS[environment] === apiOrigin)
      return CHECKOUT_ORIGINS[environment];
  return undefined;
}

export function isEnvironment(value: unknown): value is Environment {
  return typeof value === "string" && Object.hasOwn(API_ORIGINS, value);
}

/**
 * 接続先を決める。environment だけなら既知のオリジン、apiOrigin だけならそのオリジン、
 * どちらも無ければ本番。両方あって食い違えば invalid_input にする
 * （sandbox のつもりで本番を指すオリジンが残る取り違えを止める）。
 */
export function resolveApiOrigin(options: {
  apiOrigin?: string;
  environment?: string;
}): string {
  const { environment } = options;
  if (environment !== undefined && !isEnvironment(environment))
    throw new KuzilaError("invalid_input");
  const known = environment ? API_ORIGINS[environment] : undefined;
  if (options.apiOrigin === undefined) return known ?? API_ORIGINS.production;
  const given = canonicalOrigin(origin(options.apiOrigin).origin);
  if (known && given !== known) throw new KuzilaError("invalid_input");
  return given;
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export type Send = (
  path: string,
  method: string,
  body?: unknown,
  extra?: Record<string, string>,
) => Promise<{ response: Response; data: unknown }>;
export function transport(options: ClientOptions, apiKey?: string): Send {
  serverOnly();
  const base = resolveApiOrigin(options);
  const timeoutMs = options.timeoutMs ?? 10000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000)
    throw new KuzilaError("invalid_input");
  const request = options.fetch ?? globalThis.fetch;
  return async (path, method, body, extra) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers({ Accept: "application/json", ...extra });
      if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
      // FormDataはContent-Typeを設定しない（boundaryをfetchが付けるため）。
      const multipart = body instanceof FormData;
      if (body !== undefined && !multipart)
        headers.set("Content-Type", "application/json");
      const response = await request(`${base}/external/v1${path}`, {
        method,
        headers,
        body: body === undefined || multipart ? body : JSON.stringify(body),
        signal: controller.signal,
        // リダイレクトは追わない。"error"だと通信障害と区別できないため、
        // "manual"で受けて3xx（ブラウザ互換実装ではopaqueredirect）を明示的に拒否する。
        redirect: "manual",
        cache: "no-store",
        credentials: "omit",
      });
      if (
        response.type === "opaqueredirect" ||
        (response.status >= 300 && response.status < 400)
      )
        throw new KuzilaError("unexpected_redirect", response.status);
      // 本文を持たない成功応答（204）は、呼び出し側が本文を要求するかで判断する。
      if (response.status === 204) return { response, data: null };
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        throw new KuzilaError("invalid_response", response.status);
      }
      return { response, data };
    } catch (error) {
      if (error instanceof KuzilaError) throw error;
      // fetchの例外やURLを保持しない。コード・JWT・APIキーのログ混入を防ぐ。
      throw new KuzilaError(
        controller.signal.aborted ? "timeout" : "network_error",
      );
    } finally {
      clearTimeout(timer);
    }
  };
}
export function failure(response: Response, data: unknown): KuzilaError {
  // 外部APIの`{error: {code, request_id}}`に加え、RFC 8628の`{error: "<code>"}`も受ける。
  const error = record(data) && record(data.error) ? data.error : {};
  const code =
    typeof error.code === "string"
      ? error.code
      : record(data) && typeof data.error === "string"
        ? data.error
        : "invalid_response";
  const requestId =
    typeof error.request_id === "string" &&
    /^req_[a-zA-Z0-9_-]{1,96}$/.test(error.request_id)
      ? error.request_id
      : undefined;
  const retry = response.headers.get("Retry-After");
  return new KuzilaError(
    code,
    response.status,
    requestId,
    retry && /^\d{1,8}$/.test(retry) ? Number(retry) : undefined,
  );
}
