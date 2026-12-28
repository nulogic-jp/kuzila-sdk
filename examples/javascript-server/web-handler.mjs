import {
  createCustomerClient,
  customerCookie,
  enterRedirectResponse,
  KuzilaError,
  readHandoffCode,
  removeHandoffCode,
  trustedSiteUrl,
} from "@nulogic/kuzila-sdk";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`サーバー設定 ${name} が必要です。`);
  }
  return value;
}

function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

function denialStatus(reason) {
  if (reason === "unavailable") return 503;
  if (reason === "no_session") return 401;
  return 403;
}

function deniedResponse(entitlement, asJson = false) {
  const { reason } = entitlement;
  const status = denialStatus(reason);
  if (asJson) {
    // Route相当のJSON応答はリダイレクトせず、enter_urlを本文へ含めるだけにする。
    const body =
      reason !== "unavailable" && entitlement.enterUrl
        ? { error: reason, enter_url: entitlement.enterUrl }
        : { error: reason };
    return Response.json(body, { status, headers: privateHeaders });
  }
  const message =
    reason === "unavailable"
      ? "権限を確認できません。時間をおいて再試行してください。"
      : reason === "revoked"
        ? "この商品の利用権限は無効です。"
        : reason === "no_grant"
          ? "この商品の購入権限がありません。"
          : "購入時のメールアドレスで再入場してください。";
  return new Response(
    `<!doctype html><html lang="ja"><meta charset="utf-8"><title>アクセス拒否</title><main><h1>コンテンツを表示できません</h1><p>${message}</p></main>`,
    {
      status,
      headers: {
        ...privateHeaders,
        "Content-Type": "text/html; charset=utf-8",
      },
    },
  );
}

/**
 * Web標準Request/Responseを扱うフレームワーク向けのハンドラーを作る。
 * APIキーは不要で、購入者CookieだけをKuzilaへ転送する。
 */
export function createWebHandler(config, dependencies = {}) {
  // 接続先はKUZILA_ENVIRONMENT（production / sandbox）で選ぶ。どちらも無ければ本番。
  // KUZILA_API_ORIGINはKuzilaを手元で動かす開発時だけ指定する。
  const apiOrigin = config.apiOrigin || undefined;
  const environment = config.environment || undefined;
  const siteOrigin = required(config.siteOrigin, "KUZILA_SITE_ORIGIN");
  const productId = required(config.productId, "KUZILA_PRODUCT_ID");
  const checkoutUrl = (() => {
    const url = new URL(required(config.checkoutUrl, "KUZILA_CHECKOUT_URL"));
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      throw new Error("サーバー設定 KUZILA_CHECKOUT_URL が不正です。");
    }
    return url.href;
  })();
  const protectedContent = required(
    config.protectedContent,
    "KUZILA_PROTECTED_CONTENT",
  );
  const membersUrl = trustedSiteUrl(siteOrigin, "/members");
  const customer =
    dependencies.customerClient ??
    createCustomerClient({
      apiOrigin,
      environment,
      timeoutMs: config.timeoutMs ?? 3000,
    });
  const reportError =
    dependencies.reportError ??
    ((operation) => {
      // コード、Cookie、例外本文、設定値はログへ含めない。
      console.error("[kuzila] サーバー処理エラー", { operation });
    });

  // コード交換の結果を次の1回の要求へ伝える、秘密を含まない印。
  function handoffMark(value, maxAge) {
    const secure = membersUrl.protocol === "https:" ? "; Secure" : "";
    return `kuzila_handoff=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
  }

  function hasHandoffMark(request) {
    return /(?:^|;\s*)kuzila_handoff=[^;\s]/.test(
      request.headers.get("Cookie") ?? "",
    );
  }

  async function entitlement(request) {
    try {
      return await customer.checkEntitlement({
        productId,
        cookieHeader: request.headers.get("Cookie") ?? undefined,
      });
    } catch {
      return { entitled: false, reason: "unavailable" };
    }
  }

  function home() {
    return new Response(
      `<!doctype html><html lang="ja"><meta charset="utf-8"><title>商品</title><main><h1>商品</h1><a href="${escapeHtml(checkoutUrl)}">購入する</a></main>`,
      {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Referrer-Policy": "strict-origin",
        },
      },
    );
  }

  async function members(request, requestUrl) {
    // 限定ページのURLのまま交換し、コードを除いた同じURLへ戻す。
    // 別のURLを挟むと `kuzila test-purchase` の入場確認が通らない。
    let code;
    try {
      code = readHandoffCode(requestUrl);
    } catch {
      // 空や複数のコードも、交換せずにURLから除く。
      code = "";
    }
    if (code !== undefined) return handoff(requestUrl, code);

    // コード交換の直後は、enter_urlがあっても再リダイレクトせず拒否画面に留める
    // （無限リダイレクトの回避）。印は1回だけ使い、この応答で消す。
    const haltRedirect = hasHandoffMark(request);
    const response = await membersPage(request, haltRedirect);
    if (haltRedirect) response.headers.append("Set-Cookie", handoffMark("", 0));
    return response;
  }

  async function membersPage(request, haltRedirect) {
    const result = await entitlement(request);
    if (!result.entitled) {
      const redirectResponse = haltRedirect
        ? undefined
        : enterRedirectResponse(result, productId);
      return redirectResponse ?? deniedResponse(result);
    }
    return new Response(
      `<!doctype html><html lang="ja"><meta charset="utf-8"><title>購入者限定</title><main><h1>購入者限定ページ</h1><p>${escapeHtml(protectedContent)}</p></main>`,
      {
        headers: {
          ...privateHeaders,
          "Content-Type": "text/html; charset=utf-8",
        },
      },
    );
  }

  async function protectedApi(request) {
    const result = await entitlement(request);
    // JSON APIはリダイレクトせず、enter_urlを本文へ含めるだけにする。
    if (!result.entitled) return deniedResponse(result, true);
    return Response.json(
      { content: protectedContent },
      { headers: privateHeaders },
    );
  }

  async function handoff(requestUrl, code) {
    // 戻り先は信頼済みのsite originから作り、入場コード以外のクエリは残す。
    const target = new URL(membersUrl);
    target.search = removeHandoffCode(requestUrl).search;
    const headers = new Headers({ ...privateHeaders, Location: target.href });
    let mark = "ok";
    try {
      if (!code) {
        throw new KuzilaError("invalid_code", 400);
      }
      const { token } = await customer.exchangeHandoff(code);
      headers.append("Set-Cookie", customerCookie(token, membersUrl.origin));
    } catch (error) {
      const invalid =
        error instanceof KuzilaError && error.code === "invalid_code";
      if (!invalid) reportError("購入者コード交換");
      mark = invalid ? "invalid_code" : "unavailable";
    }
    headers.append("Set-Cookie", handoffMark(mark, 60));
    // 単回コードは必ずURLから除去し、交換失敗時も既存の購入者Cookieは消さない。
    return new Response(null, { status: 303, headers });
  }

  return async function handle(request) {
    if (!(request instanceof Request)) {
      throw new TypeError("Web標準Requestが必要です。");
    }
    const requestUrl = new URL(request.url);
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { ...privateHeaders, Allow: "GET" },
      });
    }
    if (requestUrl.pathname === "/") {
      return home();
    }
    if (requestUrl.pathname === "/members") {
      return members(request, requestUrl);
    }
    if (requestUrl.pathname === "/api/protected") {
      return protectedApi(request);
    }
    return new Response("Not Found", { status: 404 });
  };
}
