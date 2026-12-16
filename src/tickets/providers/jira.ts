// Jira — REST only. There is no first-party Jira CLI to shell out to, so `--transport cli`
// is a usage error here rather than a silent fallback.
//
// Two Jira-specific facts shape this file:
//
//  • API v3 requires ADF (Atlassian Document Format) for `description`, not Markdown. A real
//    Markdown→ADF converter is a library, and this engine has no dependencies — so we emit
//    one ADF paragraph per Markdown line. The text is faithful and readable; the formatting
//    is not rendered. `ULTRA11Y_JIRA_API=2` switches to the v2 endpoint, which takes a plain
//    string, for Jira Server/DC or anyone who prefers wiki markup.
//
//  • JQL's `~` is a fuzzy, punctuation-stripping text match, so it can NEVER decide whether a
//    ticket already exists. It is used only to narrow the candidate set (the constant `ultra11y`
//    label, or the word every title opens with: a project that refuses labels has tickets without
//    them); the exact title comparison happens client-side in planPush, the same way it does for
//    GitHub and GitLab.
//
// And its search has two addresses. Jira Cloud retired `/search` in 2025 (it answers 410) for
// `/search/jql`, which Server and Data Center do not have (404): see `list`.
import { HttpError, reasonFrom, requestJson } from "../http.js";
import type { Severity } from "../../types.js";
import type { CreateOutcome, ExistingTicket, ProviderCapabilities, Ticket, TicketProvider, TransportMode } from "../types.js";

const CAPABILITIES: ProviderCapabilities = { bodyLimit: 32767, labels: true };

/** The constant label every ultra11y ticket carries, so JQL can bound the candidate set. */
export const JIRA_SCOPE_LABEL = "ultra11y";
/** The word of `[a11y]`, which opens every title (src/tickets/render.ts). */
const TITLE_WORD = "a11y";
/** Candidates read at most, the bound GitHub's listing has. */
const MAX_LISTED = 1000;

const PRIORITY: Record<Severity, string> = { bloquant: "Highest", majeur: "High", mineur: "Low" };

export interface JiraOptions {
  transport?: TransportMode;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface Resolved {
  url?: string;
  project?: string;
  issueType: string;
  apiVersion: "2" | "3";
  auth?: string;
  reason?: string;
}

function resolve(opts: JiraOptions): Resolved {
  const env = opts.env ?? process.env;
  const issueType = env.ULTRA11Y_JIRA_ISSUE_TYPE || "Task";
  const apiVersion = env.ULTRA11Y_JIRA_API === "2" ? "2" : "3";
  const url = (env.ULTRA11Y_JIRA_URL || "").replace(/\/+$/, "");
  const project = env.ULTRA11Y_JIRA_PROJECT;
  const base = { issueType, apiVersion, ...(url ? { url } : {}), ...(project ? { project } : {}) } as Resolved;

  if (opts.transport === "cli") return { ...base, reason: "Jira has no CLI transport — use --transport rest (the default) with ULTRA11Y_JIRA_URL and a token" };
  if (!url) return { ...base, reason: "no Jira site — set ULTRA11Y_JIRA_URL (e.g. https://acme.atlassian.net)" };
  if (!project) return { ...base, reason: "no Jira project — set ULTRA11Y_JIRA_PROJECT (the project KEY)" };

  // Jira Cloud uses Basic with an API token; Server/DC uses a Bearer PAT.
  if (env.JIRA_API_TOKEN && env.JIRA_EMAIL) return { ...base, auth: `Basic ${Buffer.from(`${env.JIRA_EMAIL}:${env.JIRA_API_TOKEN}`).toString("base64")}` };
  if (env.JIRA_TOKEN) return { ...base, auth: `Bearer ${env.JIRA_TOKEN}` };
  return { ...base, reason: "no Jira credentials — set JIRA_EMAIL + JIRA_API_TOKEN (Cloud) or JIRA_TOKEN (Server/DC)" };
}

interface Issue {
  key?: string;
  fields?: { summary?: string };
}

interface SearchPage {
  issues?: Issue[];
  total?: number;
  isLast?: boolean;
  nextPageToken?: string;
}

interface AdfNode {
  type: string;
  content?: AdfNode[];
  text?: string;
}

/** Markdown → ADF, line by line. NOT a Markdown parser: each non-empty line becomes one
 *  paragraph carrying its text verbatim. Deliberately dumb, deliberately dependency-free. */
export function toAdf(markdown: string): AdfNode {
  const content = markdown
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map<AdfNode>((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] }));
  return { type: "doc", version: 1, content: content.length ? content : [{ type: "paragraph", content: [] }] } as AdfNode & { version: number };
}

export function createJiraProvider(opts: JiraOptions = {}): TicketProvider {
  const r = resolve(opts);
  const headers = { Authorization: r.auth ?? "" };
  const http = {
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
  };

  const jql = `project = "${r.project}" AND (labels = "${JIRA_SCOPE_LABEL}" OR summary ~ "${TITLE_WORD}") ORDER BY created DESC`;

  /** One page of a search, whichever address answers it. Without `fields`, the new one gives ids only. */
  async function search(path: string, at: string): Promise<SearchPage & { issues: Issue[] }> {
    const url = `${r.url}/rest/api/${path}?jql=${encodeURIComponent(jql)}&fields=summary&maxResults=100${at}`;
    const { data } = await requestJson<SearchPage>(url, { headers, ...http });
    if (!Array.isArray(data.issues)) throw new Error("Jira answered something else than a list of issues");
    return { ...data, issues: data.issues };
  }

  /** Jira Cloud: the next page is a token, and there is no total. */
  async function searchByToken(): Promise<Issue[]> {
    const out: Issue[] = [];
    const seen = new Set<string>();
    // A page may be empty and not the last: it counts for one, so that this always ends.
    for (let read = 0, at = ""; read < MAX_LISTED; ) {
      const { issues, isLast, nextPageToken } = await search(`${r.apiVersion}/search/jql`, at);
      out.push(...issues);
      read += issues.length || 1;
      if (isLast || !nextPageToken) break;
      if (seen.has(nextPageToken)) throw new Error("Jira gave the same page of its search twice");
      seen.add(nextPageToken);
      at = `&nextPageToken=${encodeURIComponent(nextPageToken)}`;
    }
    return out;
  }

  /** Jira Server and Data Center, whose API has no version 3. */
  async function searchByOffset(): Promise<Issue[]> {
    const out: Issue[] = [];
    while (out.length < MAX_LISTED) {
      const { issues, total } = await search("2/search", `&startAt=${out.length}`);
      out.push(...issues);
      // A server may answer shorter pages than it was asked: `total` says whether there are more.
      if (!issues.length || (total === undefined ? issues.length < 100 : out.length >= total)) break;
    }
    return out;
  }

  /** The new search, or the old one where the new one is not there. Any other failure is one. */
  async function list(): Promise<ExistingTicket[]> {
    const issues = await searchByToken().catch((e: unknown) => {
      if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return searchByOffset();
      throw e;
    });
    return issues.flatMap((i) => (i.fields?.summary ? [{ title: i.fields.summary, ...(i.key ? { id: i.key, url: `${r.url}/browse/${i.key}` } : {}) }] : []));
  }

  function fields(t: Ticket, opt: { priority: boolean; labels: boolean }): Record<string, unknown> {
    return {
      project: { key: r.project },
      summary: t.title,
      description: r.apiVersion === "3" ? toAdf(t.body) : t.body,
      issuetype: { name: r.issueType },
      ...(opt.labels ? { labels: [...new Set([...t.labels, JIRA_SCOPE_LABEL])].map((l) => l.replace(/\s+/g, "-")) } : {}),
      ...(opt.priority ? { priority: { name: PRIORITY[t.severity] } } : {}),
    };
  }

  async function post(t: Ticket, opt: { priority: boolean; labels: boolean }) {
    return requestJson<{ key?: string }>(`${r.url}/rest/api/${r.apiVersion}/issue`, { method: "POST", headers, body: { fields: fields(t, opt) }, ...http });
  }

  async function create(t: Ticket): Promise<CreateOutcome> {
    // Degradation ladder: a Jira project that has not configured `priority` (or forbids
    // labels on this issue type) 400s. Shed the optional field and retry rather than lose
    // the ticket — the same posture as GitHub's unlabelled retry.
    const attempts: Array<{ priority: boolean; labels: boolean }> = [
      { priority: true, labels: true },
      { priority: false, labels: true },
      { priority: false, labels: false },
    ];
    let last = "";
    for (const opt of attempts) {
      try {
        const { data } = await post(t, opt);
        return { ok: true, ...(data.key ? { id: data.key, url: `${r.url}/browse/${data.key}` } : {}) };
      } catch (e) {
        last = e instanceof HttpError ? reasonFrom(e.detail) : e instanceof Error ? e.message : String(e);
        if (!(e instanceof HttpError) || e.status !== 400) return { ok: false, reason: last };
      }
    }
    return { ok: false, reason: last };
  }

  return {
    id: "jira",
    transport: "rest",
    capabilities: CAPABILITIES,
    available: () => r.reason === undefined,
    unavailableReason: () => r.reason,
    list,
    create,
  };
}
