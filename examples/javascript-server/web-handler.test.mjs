import assert from "node:assert/strict";
import { test } from "node:test";
import { KuzilaError } from "@nulogic/kuzila-sdk";
import { createNodeServer } from "./node-server.mjs";
import { createWebHandler } from "./web-handler.mjs";

const config = {
  apiOrigin: "https://api.example.com",
  siteOrigin: "https://site.example.com",
  productId: "prod_example",
  checkoutUrl: "https://checkout.example.com/buy/example",
  protectedContent: "購入者限定 <本文>",
};
function handler(customerClient, reportError = () => {}) {
  return createWebHandler(config, { customerClient, reportError });
}

test("保存済みcheckout URLを購入ボタンへ設定する", async () => {
  const handle = handler({});
  const response = await handle(new Request("https://site.example.com/"));

  assert.equal(response.status, 200);
  assert.match(
    await response.text(),
    /href="https:\/\/checkout\.example\.com\/buy\/example"/,
  );
});

test("未購入者へ限定本文を返さない", async () => {
  const handle = handler({
    checkEntitlement: async () => ({ entitled: false, reason: "no_grant" }),
  });
  const response = await handle(
    new Request("https://site.example.com/members"),
  );

  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.doesNotMatch(await response.text(), /購入者限定 <本文>/);
});

test("Cookieを使って権利確認し、限定本文をHTMLエスケープする", async () => {
  let input;
  const handle = handler({
    checkEntitlement: async (value) => {
      input = value;
      return { entitled: true };
    },
  });
  const response = await handle(
    new Request("https://site.example.com/members", {
      headers: { Cookie: "cozeni_customer=customer.token" },
    }),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(input, {
    productId: "prod_example",
    cookieHeader: "cozeni_customer=customer.token",
  });
  assert.match(await response.text(), /購入者限定 &lt;本文&gt;/);
});

test("Kuzila障害時は保護APIを503で拒否する", async () => {
  const handle = handler({
    checkEntitlement: async () => {
      throw new Error("接続失敗");
    },
  });
  const response = await handle(
    new Request("https://site.example.com/api/protected"),
  );

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "unavailable" });
});

const enterUrl = "https://checkout.example.com/enter?product_id=prod_example";

test("限定ページのURLでコードを交換し、Cookieと印を付けて同じURLへ303で戻す", async () => {
  let code;
  const handle = handler({
    exchangeHandoff: async (value) => {
      code = value;
      return { token: "customer.token" };
    },
  });
  const response = await handle(
    new Request(
      "https://site.example.com/members?ref=mail&cozeni_code=one-time-code",
    ),
  );

  // `kuzila test-purchase` の入場確認の条件（303・同じURL・購入者Cookie）。
  assert.equal(code, "one-time-code");
  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get("Location"),
    "https://site.example.com/members?ref=mail",
  );
  const [customer, mark] = response.headers.getSetCookie();
  assert.match(customer, /^kuzila_customer=customer\.token;.*HttpOnly/);
  assert.match(
    mark,
    /^kuzila_handoff=ok;.*Max-Age=60;.*HttpOnly; SameSite=Lax; Secure$/,
  );
});

test("交換の失敗は印で伝え、購入者Cookieを変えない", async () => {
  for (const [error, expected] of [
    [new KuzilaError("invalid_code", 400), "invalid_code"],
    [new Error("接続失敗"), "unavailable"],
  ]) {
    const handle = handler({
      exchangeHandoff: async () => {
        throw error;
      },
    });
    const response = await handle(
      new Request("https://site.example.com/members?cozeni_code=one-time-code"),
    );

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("Location"),
      "https://site.example.com/members",
    );
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length, 1);
    assert.match(cookies[0], new RegExp(`^kuzila_handoff=${expected};`));
  }
});

test("印が付いたリクエストで拒否された場合、enter_urlへ再リダイレクトせず印を消す", async () => {
  for (const [mark, reason, status] of [
    ["ok", "no_grant", 403],
    ["invalid_code", "no_session", 401],
    ["unavailable", "no_session", 401],
  ]) {
    const handle = handler({
      checkEntitlement: async () => ({ entitled: false, reason, enterUrl }),
    });
    const response = await handle(
      new Request("https://site.example.com/members", {
        headers: { Cookie: `kuzila_handoff=${mark}` },
      }),
    );

    assert.equal(response.status, status);
    assert.equal(response.headers.has("Location"), false);
    assert.match(
      response.headers.get("Set-Cookie"),
      /^kuzila_handoff=; .*Max-Age=0/,
    );
  }
});

test("印が付いたリクエストで許可された場合は本文を返して印を消す", async () => {
  const handle = handler({
    checkEntitlement: async () => ({ entitled: true }),
  });
  const response = await handle(
    new Request("https://site.example.com/members", {
      headers: { Cookie: "kuzila_customer=a.b.c; kuzila_handoff=ok" },
    }),
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("Set-Cookie"), /^kuzila_handoff=; /);
});

test("通常の拒否ではenter_urlへ1回だけリダイレクトする", async () => {
  const handle = handler({
    checkEntitlement: async () => ({
      entitled: false,
      reason: "no_grant",
      enterUrl: "https://checkout.example.com/enter?product_id=prod_example",
    }),
  });
  const response = await handle(
    new Request("https://site.example.com/members"),
  );

  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get("Location"),
    "https://checkout.example.com/enter?product_id=prod_example",
  );
});

test("空または重複したhandoff codeをURLから除去する", async () => {
  const handle = handler({});
  for (const query of [
    "cozeni_code=",
    "cozeni_code=first&cozeni_code=second",
    "kuzila_code=",
    "kuzila_code=first&cozeni_code=second",
  ]) {
    const response = await handle(
      new Request(`https://site.example.com/members?${query}`),
    );

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("Location"),
      "https://site.example.com/members",
    );
    assert.match(
      response.headers.get("Set-Cookie"),
      /^kuzila_handoff=invalid_code;/,
    );
  }
});

test("Node HTTP接続でもHostヘッダーをredirect先へ利用しない", async () => {
  const server = createNodeServer(config, {
    customerClient: {
      exchangeHandoff: async () => ({ token: "customer.token" }),
    },
    reportError: () => {},
  });
  const nodeHandler = server.listeners("request")[0];
  const completed = new Promise((resolve) => {
    const outgoing = {
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
        return this;
      },
      end(body) {
        resolve({ status: this.status, headers: this.headers, body });
      },
    };
    nodeHandler(
      {
        url: "/members?cozeni_code=one-time-code",
        method: "GET",
        headers: { host: "evil.example" },
      },
      outgoing,
    );
  });
  const response = await completed;

  assert.equal(response.status, 303);
  assert.equal(response.headers.location, "https://site.example.com/members");
  // 2つのSet-Cookieがまとめられたり落ちたりしない。
  assert.equal(response.headers["set-cookie"].length, 2);
});

test("KUZILA_ENVIRONMENTで接続先を選び、不正な値なら起動時に止める", async () => {
  const { apiOrigin: _, ...withoutOrigin } = config;
  const requested = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requested.push(String(input));
    return new Response(
      JSON.stringify({ entitled: false, reason: "no_session" }),
    );
  };
  try {
    const handle = createWebHandler(
      { ...withoutOrigin, environment: "sandbox" },
      { reportError: () => {} },
    );
    await handle(new Request("https://site.example.com/members"));
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.match(requested[0] ?? "", /^https:\/\/api-sandbox\.kuzila\.jp\//);
  assert.throws(() =>
    createWebHandler({ ...withoutOrigin, environment: "staging" }),
  );
  assert.throws(() =>
    createWebHandler({
      ...config,
      apiOrigin: "https://api.kuzila.jp",
      environment: "sandbox",
    }),
  );
});

test("新しい名前の入場コードも交換し、戻り先から消す", async () => {
  let code;
  const handle = handler({
    exchangeHandoff: async (value) => {
      code = value;
      return { token: "customer.token" };
    },
  });
  const response = await handle(
    new Request("https://site.example.com/members?kuzila_code=new-code"),
  );
  assert.equal(code, "new-code");
  assert.equal(
    response.headers.get("Location"),
    "https://site.example.com/members",
  );
});
