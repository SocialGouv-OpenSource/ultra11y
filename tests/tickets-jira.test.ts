import { describe, it, expect } from "vitest";
import { createJiraProvider, toAdf, JIRA_SCOPE_LABEL } from "../src/tickets/providers/jira.js";
import { pushTickets } from "../src/tickets/push.js";
import type { Ticket } from "../src/tickets/types.js";

const T = (over: Partial<Ticket> = {}): Ticket => ({
  title: "[a11y] WCAG 1.1.1 — Non-text Content",
  body: "line one\n\nline two",
  labels: ["accessibility", "wcag", "bloquant"],
  severity: "bloquant",
  advisory: false,
  scope: { grain: "criterion", criteriaId: "1.1.1" },
  occurrences: [],
  ...over,
});

const ENV = { ULTRA11Y_JIRA_URL: "https://acme.atlassian.net", ULTRA11Y_JIRA_PROJECT: "A11Y", JIRA_EMAIL: "me@acme.com", JIRA_API_TOKEN: "j-s3cret" };

function fetchStub(responses: Array<{ ok?: boolean; status?: number; body?: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const r = responses.shift() ?? { ok: true, body: {} };
    return {
      ok: r.ok ?? true,
      status: r.status ?? 200,
      headers: new Headers(),
      text: async () => JSON.stringify(r.body ?? {}),
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("configuration", () => {
  it("is REST-only: --transport cli is a usage error, not a silent fallback", () => {
    const p = createJiraProvider({ transport: "cli", env: ENV });
    expect(p.available()).toBe(false);
    expect(p.unavailableReason()).toContain("no CLI transport");
  });

  it("asks for the site and the project by name", () => {
    expect(createJiraProvider({ env: {} }).unavailableReason()).toContain("ULTRA11Y_JIRA_URL");
    expect(createJiraProvider({ env: { ULTRA11Y_JIRA_URL: "https://x" } }).unavailableReason()).toContain("ULTRA11Y_JIRA_PROJECT");
  });

  it("builds Basic auth from email + api token (Cloud)", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A11Y-1" } }]);
    await createJiraProvider({ env: ENV, fetchImpl: impl }).create(T());
    const h = calls[0]?.init.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Basic ${Buffer.from("me@acme.com:j-s3cret").toString("base64")}`);
  });

  it("falls back to a Bearer PAT (Server/DC)", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A11Y-1" } }]);
    const env = { ULTRA11Y_JIRA_URL: "https://jira.acme.com", ULTRA11Y_JIRA_PROJECT: "A11Y", JIRA_TOKEN: "pat" };
    await createJiraProvider({ env, fetchImpl: impl }).create(T());
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe("Bearer pat");
  });

  it("never echoes a credential in the unavailable reason", () => {
    const p = createJiraProvider({ env: { JIRA_API_TOKEN: "j-s3cret" } });
    expect(p.unavailableReason()).not.toContain("j-s3cret");
  });
});

describe("the ADF renderer", () => {
  it("emits one paragraph per non-empty line, text verbatim", () => {
    const doc = toAdf("a\n\nb") as { type: string; content: Array<{ content: Array<{ text: string }> }> };
    expect(doc.type).toBe("doc");
    expect(doc.content).toHaveLength(2);
    expect(doc.content.map((p) => p.content[0]?.text)).toEqual(["a", "b"]);
  });

  it("never produces an empty document, which Jira rejects", () => {
    const doc = toAdf("") as { content: unknown[] };
    expect(doc.content).toHaveLength(1);
  });
});

describe("creating an issue", () => {
  it("posts v3 with an ADF description by default", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A11Y-7" } }]);
    const r = await createJiraProvider({ env: ENV, fetchImpl: impl }).create(T());
    expect(r).toMatchObject({ ok: true, id: "A11Y-7", url: "https://acme.atlassian.net/browse/A11Y-7" });
    expect(calls[0]?.url).toContain("/rest/api/3/issue");
    const f = JSON.parse(calls[0]?.init.body as string).fields;
    expect(f.project).toEqual({ key: "A11Y" });
    expect(f.summary).toBe(T().title);
    expect(f.issuetype).toEqual({ name: "Task" });
    expect(f.description.type).toBe("doc");
    expect(f.priority).toEqual({ name: "Highest" });
    expect(f.labels).toContain(JIRA_SCOPE_LABEL);
  });

  it("sends the markdown as a plain string when ULTRA11Y_JIRA_API=2", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A11Y-8" } }]);
    await createJiraProvider({ env: { ...ENV, ULTRA11Y_JIRA_API: "2" }, fetchImpl: impl }).create(T());
    expect(calls[0]?.url).toContain("/rest/api/2/issue");
    expect(JSON.parse(calls[0]?.init.body as string).fields.description).toBe("line one\n\nline two");
  });

  it("maps severity onto a Jira priority", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A" } }, { body: { key: "B" } }]);
    const p = createJiraProvider({ env: ENV, fetchImpl: impl });
    await p.create(T({ severity: "majeur" }));
    await p.create(T({ severity: "mineur" }));
    expect(JSON.parse(calls[0]?.init.body as string).fields.priority).toEqual({ name: "High" });
    expect(JSON.parse(calls[1]?.init.body as string).fields.priority).toEqual({ name: "Low" });
  });

  it("honours a custom issue type", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A" } }]);
    await createJiraProvider({ env: { ...ENV, ULTRA11Y_JIRA_ISSUE_TYPE: "Bug" }, fetchImpl: impl }).create(T());
    expect(JSON.parse(calls[0]?.init.body as string).fields.issuetype).toEqual({ name: "Bug" });
  });

  // A project that has not configured `priority` 400s. Shed the optional field, keep the ticket.
  it("retries without priority, then without labels, on a 400", async () => {
    const { impl, calls } = fetchStub([
      { ok: false, status: 400, body: { errors: { priority: "Field 'priority' cannot be set" } } },
      { ok: false, status: 400, body: { errors: { labels: "Field 'labels' cannot be set" } } },
      { body: { key: "A11Y-9" } },
    ]);
    const r = await createJiraProvider({ env: ENV, fetchImpl: impl }).create(T());
    expect(r).toMatchObject({ ok: true, id: "A11Y-9" });
    expect(JSON.parse(calls[1]?.init.body as string).fields.priority).toBeUndefined();
    expect(JSON.parse(calls[2]?.init.body as string).fields.labels).toBeUndefined();
  });

  it("stops immediately on a non-400 and surfaces Jira's own message", async () => {
    const { impl, calls } = fetchStub([{ ok: false, status: 401, body: { errorMessages: ["Client must be authenticated"] } }]);
    const r = await createJiraProvider({ env: ENV, fetchImpl: impl }).create(T());
    expect(r).toMatchObject({ ok: false, reason: "Client must be authenticated" });
    expect(calls).toHaveLength(1);
  });

  it("strips spaces from labels, which Jira forbids", async () => {
    const { impl, calls } = fetchStub([{ body: { key: "A" } }]);
    await createJiraProvider({ env: ENV, fetchImpl: impl }).create(T({ labels: ["needs triage"] }));
    expect(JSON.parse(calls[0]?.init.body as string).fields.labels).toContain("needs-triage");
  });
});

describe("de-dupe", () => {
  it("scopes the JQL by the constant label and asks only for the summary", async () => {
    const { impl, calls } = fetchStub([{ body: { issues: [{ key: "A11Y-1", fields: { summary: "one" } }] } }]);
    const got = await createJiraProvider({ env: ENV, fetchImpl: impl }).list();
    expect(got).toEqual([{ title: "one", id: "A11Y-1", url: "https://acme.atlassian.net/browse/A11Y-1" }]);
    const url = decodeURIComponent(calls[0]?.url ?? "");
    expect(url).toContain(`(labels = "${JIRA_SCOPE_LABEL}" OR summary ~ "a11y")`);
    expect(url).toContain('project = "A11Y"');
    expect(calls[0]?.url).toContain("fields=summary");
  });

  /** A project that refuses labels, and a search that answers what the JQL asks, page by page: on
   *  Jira Cloud by token at `/search/jql`, the old address being gone; on a Server by offset at
   *  `/search`, the new one and version 3 not being there. */
  function project(kind: "cloud" | "server", pageSize = 100, env: Record<string, string> = ENV) {
    const issues: { id: string; key: string; fields: { summary: string; labels: string[] } }[] = [];
    const asked: string[] = [];
    const answer = (status: number, body: unknown) =>
      ({ ok: status < 400, status, headers: new Headers(), text: async () => JSON.stringify(body) }) as unknown as Response;
    const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
      if (init.method === "POST") {
        const { summary, labels } = JSON.parse(init.body as string).fields;
        if (labels) return answer(400, { errors: { labels: "Field 'labels' cannot be set" } });
        const n = issues.length + 1;
        issues.unshift({ id: String(n), key: `A11Y-${n}`, fields: { summary, labels: [] } });
        return answer(201, { key: issues[0]!.key });
      }
      const { pathname, searchParams: q } = new URL(String(url));
      asked.push(pathname);
      const jql = q.get("jql")!;
      const found = issues.filter(
        ({ fields }) =>
          (jql.includes('labels = "ultra11y"') && fields.labels.includes("ultra11y")) || (/OR summary ~ "a11y"/.test(jql) && /\ba11y\b/.test(fields.summary)),
      );
      const size = Math.min(pageSize, Number(q.get("maxResults")));
      if (kind === "cloud") {
        if (/\/[23]\/search$/.test(pathname)) return answer(410, { errorMessages: ["The requested API has been removed."] });
        if (!/\/[23]\/search\/jql$/.test(pathname)) return answer(404, {});
        const token = q.get("nextPageToken");
        const at = token === null ? 0 : Number(/^after (\d+)&$/.exec(token)![1]);
        const more = at + size < found.length;
        const page = found
          .slice(at, at + size)
          .map(({ id, key, fields }) => (q.get("fields") === "summary" ? { id, key, fields: { summary: fields.summary } } : { id }));
        return answer(200, { issues: page, isLast: !more, ...(more ? { nextPageToken: `after ${at + size}&` } : {}) });
      }
      if (!/\/2\/search$/.test(pathname)) return answer(404, { errorMessages: ["not found"] });
      const at = Number(q.get("startAt"));
      return answer(200, { startAt: at, total: found.length, issues: found.slice(at, at + size) });
    }) as unknown as typeof fetch;
    return { issues, asked, push: (tickets: Ticket[]) => pushTickets(tickets, createJiraProvider({ env, fetchImpl })) };
  }

  describe.each(["cloud", "server"] as const)("over two pushes, on a Jira %s", (kind) => {
    // A Server is asked the new address once, then the old one.
    const extra = kind === "server" ? 1 : 0;

    it("files nothing twice in a project that refuses labels", async () => {
      const jira = project(kind);
      const tickets = [T(), T({ title: "[a11y] WCAG 1.1.1 — Another title" })];
      expect(await jira.push(tickets)).toMatchObject({ dedupeChecked: true, result: { created: 2, skipped: 0 } });
      expect(await jira.push(tickets)).toMatchObject({ dedupeChecked: true, result: { created: 0, skipped: 2 } });
      expect(jira.issues).toHaveLength(2);
      // Near is not the same.
      expect((await jira.push([T({ title: "[a11y] WCAG 1.1.1 Non-text Content" })])).result.created).toBe(1);
    });

    it("reads every page of the search, shorter than asked or not, and no more than a bound", async () => {
      const jira = project(kind, 50);
      const many = Array.from({ length: 130 }, (_, i) => T({ title: `[a11y] ${i}` }));
      await jira.push(many);
      const before = jira.asked.length;
      expect((await jira.push(many)).result).toMatchObject({ created: 0, skipped: 130 });
      expect(jira.asked.length - before).toBe(3 + extra);
      for (let i = 0; i < 1500; i++) jira.issues.push({ id: `${i}`, key: `O-${i}`, fields: { summary: `[a11y] other ${i}`, labels: [] } });
      const bounded = jira.asked.length;
      await jira.push([many[0]!]);
      expect(jira.asked.length - bounded).toBe(20 + extra);
    });
  });

  it("asks the new search in the version it is told to use, and never the old one when it answers", async () => {
    for (const version of ["2", "3"]) {
      const jira = project("cloud", 100, { ...ENV, ULTRA11Y_JIRA_API: version });
      await jira.push([T()]);
      expect(jira.asked).toEqual([`/rest/api/${version}/search/jql`]);
    }
  });

  it("goes on past an empty page that is not the last, and does not turn in circles", async () => {
    const empty = fetchStub([
      { body: { issues: [], isLast: false, nextPageToken: "a" } },
      { body: { issues: [{ key: "A11Y-1", fields: { summary: T().title } }], isLast: true } },
    ]);
    expect((await pushTickets([T()], createJiraProvider({ env: ENV, fetchImpl: empty.impl }))).result).toMatchObject({ created: 0, skipped: 1 });
    const same = { body: { issues: [{ key: "A11Y-1", fields: { summary: "one" } }], isLast: false, nextPageToken: "a" } };
    const circle = fetchStub([same, same, same]);
    await expect(createJiraProvider({ env: ENV, fetchImpl: circle.impl }).list()).rejects.toThrow("twice");
    expect(circle.calls).toHaveLength(2);
  });

  it.each([
    ["is refused", [{ ok: false, status: 500, body: {} }]],
    ["answers no list", [{ body: { message: "moved" } }]],
    [
      "has no address left",
      [
        { ok: false, status: 404, body: {} },
        { ok: false, status: 410, body: {} },
      ],
    ],
  ])("does not read a search that %s as an empty project, and still files the backlog", async (_, answers) => {
    const { impl } = fetchStub([...answers, { body: { key: "A11Y-9" } }]);
    const pushed = await pushTickets([T()], createJiraProvider({ env: ENV, fetchImpl: impl }));
    expect(pushed).toMatchObject({ dedupeChecked: false, result: { created: 1, skipped: 0 } });
  });
});
