import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ cookies: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      state.cookies.has(name)
        ? { name, value: state.cookies.get(name) }
        : undefined,
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { url });
  },
}));

import {
  clearCustomerCookie,
  createCustomerClient,
  customerCookie,
  KuzilaError,
  readHandoffCode,
  removeHandoffCode,
} from "../src/index.js";
import {
  clearKuzilaHandoff,
  handleKuzilaHandoff,
  nextEntitlement,
  portalRedirect,
  requireEntitlement,
} from "../src/next.js";

const SITE = "https://creator.example";
const CREATOR = "cre_0123456789abcdef0123456789abcdef";
const PORTAL = `https://checkout.kuzila.jp/portal/${CREATOR}`;
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
let fetch: ReturnType<typeof vi.fn>;
function api(respond: () => Response) {
  fetch = vi.fn(async () => respond());
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const sentCookie = () =>
  new Headers(
    (fetch.mock.calls[0]?.[1] as RequestInit | undefined)?.headers,
  ).get("cookie");

beforeEach(() => {
  state.cookies.clear();
  vi.stubEnv("KUZILA_SITE_ORIGIN", SITE);
  vi.stubEnv("KUZILA_API_ORIGIN", "");
  vi.stubEnv("KUZILA_ENVIRONMENT", "");
  vi.stubEnv("COZENI_API_ORIGIN", "");
  vi.stubEnv("COZENI_ENVIRONMENT", "");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const cases: [string, string, string | null][] = [
  ["新名", "kuzila_customer=new.a.b", "new.a.b"],
  ["旧名だけ（互換）", "cozeni_customer=old.a.b", "old.a.b"],
  [
    "両方あれば新名",
    "cozeni_customer=old.a.b; kuzila_customer=new.a.b",
    "new.a.b",
  ],
  [
    "新名が不正なら旧名へ落とさない",
    "kuzila_customer=bad token; cozeni_customer=old.a.b",
    null,
  ],
  [
    "新名が空でも旧名へ落とさない",
    "kuzila_customer=; cozeni_customer=old.a.b",
    null,
  ],
  [
    "新名が複数なら拒否",
    "kuzila_customer=a; kuzila_customer=b; cozeni_customer=old.a.b",
    null,
  ],
  ["旧名が複数なら拒否", "cozeni_customer=a; cozeni_customer=b", null],
  [
    "signed_out は旧名が残っていても未入場",
    "cozeni_customer=old.a.b; kuzila_customer=signed_out",
    null,
  ],
];

describe("購入者Cookieの読み取り", () => {
  it.each(cases)("%s", async (_label, header, token) => {
    api(() => json({ entitled: true }));
    await createCustomerClient({}).checkEntitlement({
      productId: "prd_1",
      cookieHeader: header,
    });
    expect(sentCookie()).toBe(token ? `kuzila_customer=${token}` : null);
  });

  const stored: [string, Record<string, string>, string | null][] = [
    ["新名", { kuzila_customer: "new.a.b" }, "new.a.b"],
    ["旧名だけ（互換）", { cozeni_customer: "old.a.b" }, "old.a.b"],
    [
      "両方あれば新名",
      { cozeni_customer: "old.a.b", kuzila_customer: "new.a.b" },
      "new.a.b",
    ],
    [
      "新名が不正",
      { cozeni_customer: "old.a.b", kuzila_customer: "bad token" },
      null,
    ],
    [
      "signed_out",
      { cozeni_customer: "old.a.b", kuzila_customer: "signed_out" },
      null,
    ],
  ];
  it.each(stored)("nextEntitlement: %s", async (_label, cookies, token) => {
    for (const [name, value] of Object.entries(cookies))
      state.cookies.set(name, value);
    api(() => json({ entitled: true }));
    await nextEntitlement({
      apiOrigin: "https://api.kuzila.jp",
      productId: "prd_1",
    });
    expect(sentCookie()).toBe(token ? `kuzila_customer=${token}` : null);
  });
  it.each(stored)("portalRedirect: %s", async (_label, cookies, token) => {
    for (const [name, value] of Object.entries(cookies))
      state.cookies.set(name, value);
    api(() => json({ url: `${PORTAL}?kuzila_portal_code=abc` }));
    const response = await portalRedirect(CREATOR);
    expect(response.status).toBe(302);
    if (token) expect(sentCookie()).toBe(`kuzila_customer=${token}`);
    else {
      expect(fetch).not.toHaveBeenCalled();
      expect(response.headers.get("location")).toBe(PORTAL);
    }
  });
});

describe("購入者Cookieの書き込みと消去", () => {
  it("新名で書く", () => {
    expect(customerCookie("a.b.c", SITE)).toBe(
      "kuzila_customer=a.b.c; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure",
    );
  });
  it("消去は旧名を無効にする印を7日間残す", async () => {
    const cleared = clearCustomerCookie(SITE);
    expect(cleared).toBe(
      "kuzila_customer=signed_out; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure",
    );
    expect(clearCustomerCookie("http://127.0.0.1:3000")).not.toContain(
      "Secure",
    );
    api(() => json({ url: `${PORTAL}?kuzila_portal_code=abc` }));
    await expect(
      createCustomerClient({}).createPortalLink({
        cookieHeader: `cozeni_customer=old.a.b; ${cleared.split(";")[0]}`,
      }),
    ).rejects.toMatchObject({ code: "no_session" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("入場コード", () => {
  it.each(["kuzila_code", "cozeni_code"])("%s を読む", (name) => {
    expect(readHandoffCode(`${SITE}/members?${name}=once`)).toBe("once");
    expect(readHandoffCode(new URL(`${SITE}/members?${name}=once`))).toBe(
      "once",
    );
  });
  it("無ければ undefined", () => {
    expect(readHandoffCode(`${SITE}/members?code=x`)).toBeUndefined();
  });
  const malformed = [
    "kuzila_code=",
    "cozeni_code=",
    "kuzila_code=a&kuzila_code=b",
    "cozeni_code=a&cozeni_code=b",
    "kuzila_code=a&cozeni_code=a",
  ];
  it.each(malformed)("空・複数（%s）は invalid_input", (query) => {
    expect(() => readHandoffCode(`${SITE}/members?${query}`)).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });
  it("URLでない値は invalid_input", () => {
    expect(() => readHandoffCode("/members?kuzila_code=a")).toThrow(
      KuzilaError,
    );
    expect(() => removeHandoffCode("/members")).toThrow(KuzilaError);
  });
  it("removeHandoffCode は両方を消し、元のURLを変えない", () => {
    const url = new URL(`${SITE}/members?x=1&kuzila_code=a&cozeni_code=b&y=2`);
    expect(removeHandoffCode(url).href).toBe(`${SITE}/members?x=1&y=2`);
    expect(url.searchParams.has("kuzila_code")).toBe(true);
  });

  it.each(["kuzila_code", "cozeni_code"])(
    "%s を交換し、新名を書いて旧名を消す",
    async (name) => {
      api(() => json({ token: "buyer.jwt.token" }));
      const response = await handleKuzilaHandoff(
        new Request(`${SITE}/members?x=1&${name}=once`),
      );
      expect(response?.headers.get("location")).toBe(`${SITE}/members?x=1`);
      expect(response?.headers.getSetCookie()).toEqual([
        "kuzila_customer=buyer.jwt.token; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure",
        "cozeni_customer=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
        "kuzila_handoff=ok; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure",
      ]);
    },
  );
  it.each(malformed)(
    "handoff: %s は交換せず、戻り先から消す",
    async (query) => {
      api(() => json({ token: "t" }));
      const response = await handleKuzilaHandoff(
        new Request(`${SITE}/members?x=1&${query}`),
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(response?.headers.get("location")).toBe(`${SITE}/members?x=1`);
      expect(response?.headers.getSetCookie()).toEqual([
        "kuzila_handoff=invalid_code; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure",
      ]);
    },
  );
});

describe("ハンドオフの印の互換", () => {
  it.each(["kuzila_handoff", "cozeni_handoff"])(
    "%s があれば再リダイレクトせず、応答で消す",
    async (name) => {
      state.cookies.set(name, "unavailable");
      api(() =>
        json(
          {
            entitled: false,
            reason: "no_session",
            enter_url: "https://checkout.kuzila.jp/enter?product_id=prd_1",
          },
          401,
        ),
      );
      await expect(requireEntitlement("prd_1")).rejects.toMatchObject({
        reason: "unavailable",
      });
      const response = clearKuzilaHandoff(
        new Request(SITE, { headers: { Cookie: `${name}=ok` } }),
        new Response("ok"),
      );
      expect(response.headers.getSetCookie()).toEqual([
        `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`,
      ]);
    },
  );
});

describe("ポータルURLのクエリ名", () => {
  const link = (query: string) => {
    api(() => json({ url: `${PORTAL}?${query}` }));
    return createCustomerClient({}).createPortalLink({
      cookieHeader: "kuzila_customer=a.b.c",
    });
  };
  it.each(["kuzila_portal_code", "cozeni_portal_code"])(
    "%s を受け付ける",
    async (name) => {
      await expect(link(`${name}=abc`)).resolves.toEqual({
        url: `${PORTAL}?${name}=abc`,
      });
    },
  );
  it.each([
    "kuzila_portal_code=a&cozeni_portal_code=a",
    "kuzila_portal_code=a&kuzila_portal_code=a",
    "kuzila_portal_code=",
    "portal_code=a",
  ])("%s は拒否する", async (query) => {
    await expect(link(query)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});
