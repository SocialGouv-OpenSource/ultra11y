// What leaves a page that is acted upon (src/held-writes.ts): a GraphQL query, what a search or an answer
// about consent asks for itself, and nothing else that writes.
import { describe, expect, it } from "vitest";

import { gateWrites, type Purpose, readsGraphql } from "../src/held-writes.js";

const of = (query: unknown) => readsGraphql(JSON.stringify({ query }));

describe("readsGraphql", () => {
  it("takes a query for a read, alone, commented, shorthand or in a batch", () => {
    expect(of("query Q($id: ID) { page(id: $id) { title } }")).toBe(true);
    expect(of("{ page { title } }")).toBe(true);
    expect(of("# the page\n  query { page { title } }")).toBe(true);
    expect(of("fragment F on Page { title } query { page { ...F } }")).toBe(true);
    expect(readsGraphql(JSON.stringify([{ query: "{ a }" }, { query: "query { b }" }]))).toBe(true);
  });

  it("takes anything else for a write", () => {
    expect(of("mutation { save }")).toBe(false);
    expect(of("fragment F on Page { title } mutation { save { ...F } }")).toBe(false);
    expect(of("subscription { page }")).toBe(false);
    expect(of("remove everything")).toBe(false);
    expect(of(1)).toBe(false);
    expect(readsGraphql(JSON.stringify([{ query: "{ a }" }, { query: "mutation { b }" }]))).toBe(false);
    expect(readsGraphql("[]")).toBe(false);
    for (const body of [null, "", "id=1&query={a}", '{"id":1}', "{ a }"]) expect(readsGraphql(body), String(body)).toBe(false);
  });
});

/** The gate on a context that only exists here: what became of one request sent while it holds. */
async function sent(method: string, url: string, opts: { body?: string; headers?: Record<string, string>; purpose?: Purpose; form?: boolean } = {}) {
  let handler: (route: unknown, request: unknown) => Promise<void> = async () => {};
  const main = { page: (): unknown => page, evaluate: async () => {} };
  const page = { url: () => "https://site.example/liste", mainFrame: () => main, frames: () => [main], on: () => {} };
  const gate = await gateWrites({ addInitScript: async () => {}, route: async (_: string, h: typeof handler) => void (handler = h) }, page);
  await gate.act("hold");
  if (opts.purpose) gate.admit(opts.purpose);
  let left = false;
  await handler(
    { fallback: async () => void (left = true), abort: async () => {} },
    {
      method: () => method,
      url: () => new URL(url, "https://site.example").href,
      headers: () => opts.headers ?? {},
      postData: () => opts.body ?? null,
      frame: () => main,
      isNavigationRequest: () => opts.form === true,
      resourceType: () => (opts.form ? "document" : "fetch"),
    },
  );
  expect(gate.taken().length, "what does not leave is named").toBe(left ? 0 : 1);
  return left;
}

describe("a GraphQL query is a read only where GraphQL answers", () => {
  const body = JSON.stringify({ query: "{ a }" });

  it("leaves with POST, to an address named after GraphQL or declared as such", async () => {
    for (const url of [
      "/graphql",
      "/api/graphql?op=Q",
      "/v1/graphql/",
      "/graphql/Products",
      "/_graphql",
      "/api/2026-01/graphql.json",
      "https://api.example/gql",
    ])
      expect(await sent("POST", url, { body }), url).toBe(true);
    expect(await sent("POST", "/api", { body, headers: { accept: "application/graphql-response+json, application/json" } })).toBe(true);
    expect(await sent("POST", "/api", { body: "{ a }", headers: { "content-type": "application/graphql" } })).toBe(true);
  });

  it("is held with any other method, anywhere else, and when it writes", async () => {
    for (const method of ["DELETE", "PUT", "PATCH"]) expect(await sent(method, "/graphql", { body }), method).toBe(false);
    expect(await sent("DELETE", "/saved-searches/42", { body })).toBe(false);
    for (const url of ["/saved-searches", "/api", "/saved-graphql-queries", "/graphqlike"]) expect(await sent("POST", url, { body }), url).toBe(false);
    expect(await sent("POST", "/graphql", { body: JSON.stringify({ query: "mutation { a }" }) })).toBe(false);
    expect(await sent("POST", "/graphql", { body, headers: { "x-http-method-override": "DELETE" } })).toBe(false);
  });

  it("nor a method that calls itself another one: what is sent and what it asks for both have to read", async () => {
    for (const asked of ["GET", "HEAD", "get"])
      for (const method of ["POST", "PUT", "PATCH", "DELETE"])
        expect(await sent(method, "/page/42", { headers: { "x-http-method-override": asked } }), `${method} as ${asked}`).toBe(false);
    expect(await sent("GET", "/page/42", { headers: { "x-http-method-override": "DELETE" } })).toBe(false);
    expect(await sent("GET", "/page/42")).toBe(true);
    expect(await sent("GET", "/page/42", { headers: { "x-http-method-override": "GET" } })).toBe(true);
  });
});

describe("what an action that asks for something of its own lets through", () => {
  const search: Purpose = { for: "search", form: { to: "https://site.example/recherche-avancee", stated: true } };

  it("a search: its form, and the addresses that only answer a search", async () => {
    expect(await sent("POST", "/recherche-avancee", { purpose: search, form: true })).toBe(true);
    expect(await sent("POST", "/recherche-avancee", { purpose: search })).toBe(true);
    for (const url of ["/api/search", "/recherche", "/produits/_search", "/multi_search", "https://x.search.example/1/indexes/produits/query"])
      expect(await sent("POST", url, { purpose: { for: "search" } }), url).toBe(true);
  });

  it("never what removes, replaces or keeps something, nor what was pending for another reason", async () => {
    for (const method of ["DELETE", "PUT", "PATCH"]) {
      expect(await sent(method, "/recherche-avancee", { purpose: search }), method).toBe(false);
      expect(await sent("POST", "/recherche-avancee", { purpose: search, form: true, body: `id=1&_method=${method.toLowerCase()}` }), method).toBe(false);
    }
    for (const asked of ["PUT", "DELETE"])
      expect(await sent("POST", "/recherche-avancee", { purpose: search, form: true, headers: { "x-http-method-override": asked } }), asked).toBe(false);
    expect(await sent("POST", "/recherche-avancee", { purpose: search, form: true, headers: { "x-http-method-override": "GET" } })).toBe(true);
    for (const url of ["/saved-searches", "/searches", "/saved/search", "/search/save", "/search/42/delete", "/drafts", "/liste"])
      expect(await sent("POST", url, { purpose: search }), url).toBe(false);
    expect(await sent("POST", "/ailleurs", { purpose: search, form: true })).toBe(false);
    // A form that names no address posts to the page it is on: so may anything else in that page.
    const unstated: Purpose = { for: "search", form: { to: "https://site.example/liste", stated: false } };
    expect([await sent("POST", "/liste", { purpose: unstated, form: true }), await sent("POST", "/liste", { purpose: unstated })]).toEqual([true, false]);
  });

  it("an answer about consent: the addresses that record one, and the banner's own form", async () => {
    const consent: Purpose = { for: "consent" };
    for (const url of ["/eu-cookie-compliance/store_consent/banner", "https://api.privacy-center.org/v1/events", "https://api.axept.io/v1/app"])
      expect(await sent("POST", url, { purpose: consent }), url).toBe(true);
    expect(await sent("POST", "/choix", { purpose: { for: "consent", form: { to: "https://site.example/choix", stated: true } }, form: true })).toBe(true);
    for (const url of ["/drafts", "https://stats.example/g/collect"]) expect(await sent("POST", url, { purpose: consent }), url).toBe(false);
    expect(await sent("DELETE", "/consent", { purpose: consent })).toBe(false);
  });
});

describe("a page that another one replaces while an instrument uses it", () => {
  /** The gate, with the events of a navigation to `url` and what became of one write sent after it. */
  async function replaced(before: (gate: Awaited<ReturnType<typeof gateWrites>>) => unknown, aborted = false) {
    const on: Record<string, ((x: unknown) => void)[]> = {};
    const said: string[] = [];
    let handler: (route: unknown, request: unknown) => Promise<void> = async () => {};
    const main = { page: (): unknown => page, url: () => "https://site.example/b", evaluate: async (expr: string) => void said.push(expr) };
    const page = {
      url: () => "https://site.example/a",
      mainFrame: () => main,
      frames: () => [main],
      on: (name: string, f: (x: unknown) => void) => void (on[name] ??= []).push(f),
    };
    const gate = await gateWrites({ addInitScript: async () => {}, route: async (_: string, h: typeof handler) => void (handler = h) }, page);
    await gate.act("hold");
    await before(gate);
    const request = (method: string, url: string, document: boolean) => ({
      method: () => method,
      url: () => url,
      headers: () => ({}),
      postData: () => null,
      frame: () => main,
      isNavigationRequest: () => document,
      resourceType: () => (document ? "document" : "fetch"),
    });
    const ask = async (r: ReturnType<typeof request>) => {
      let left = false;
      await handler({ fallback: async () => void (left = true), abort: async () => {} }, r);
      return left;
    };
    const next = request("GET", main.url(), true);
    for (const f of on.request ?? []) f(next);
    const went = await ask(next);
    if (!aborted) for (const f of on.framenavigated ?? []) f(main);
    return { went, wrote: await ask(request("POST", "https://site.example/autosave", false)), said };
  }

  it("keeps on holding what the other one writes, and tells it so", async () => {
    const r = await replaced((gate) => gate.arm());
    expect(r).toMatchObject({ went: true, wrote: false });
    expect(r.said.at(-1)).toMatch(/__u11yHold = true/);
  });

  it("lets the other one load as it wants once the instrument is done, or when the user left", async () => {
    expect((await replaced(() => {})).wrote).toBe(true);
    expect(
      (
        await replaced(async (gate) => {
          await gate.arm();
          gate.disarm();
        })
      ).wrote,
    ).toBe(true);
    expect(
      (
        await replaced(async (gate) => {
          await gate.arm();
          await gate.leave();
        })
      ).wrote,
    ).toBe(true);
  });

  it("does not go anywhere when the page is to stay", async () => {
    expect(await replaced((gate) => gate.stay(), true)).toMatchObject({ went: false, wrote: false });
  });
});
