// What a GraphQL body says of itself: the one POST that is known to read (src/held-writes.ts).
import { describe, expect, it } from "vitest";

import { readsGraphql } from "../src/held-writes.js";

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
