// ONE CAPTURE STANDS FOR ONE ENTRY OF THE SAMPLE. Two entries may share an address, one of them read while
// signed in: the capture of one used to answer for both, and the page nobody read left the sample without
// a word. Every capture is synthetic: no model, no browser.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCollection, uncollectedPages } from "../src/collection.js";
import { conformityStatus } from "../src/conformity.js";
import { derivePages, matchSample, pageLabel, pageView, pagesOf, samplePages } from "../src/pages.js";
import { finalVerdicts } from "../src/standards/index.js";
import type { AuditResult, JourneyRecord } from "../src/types.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";
import { answered, review } from "./reviewed-audit.js";

const ACCOUNT = "https://example.test/compte";
const HOME = "https://example.test/";
const GUEST = { id: "guest", name: "Guest", url: ACCOUNT };
const MEMBER = { id: "member", name: "Member", url: ACCOUNT, auth: true };

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "u-sample-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

type Entry = { id: string; name: string; url: string; auth?: boolean };
const capture = (id: string, url: string, meta: Record<string, unknown> = {}): void => {
  const dom = `<html lang="fr"><head><title>${id}</title></head><body><main><h1>${id}</h1><a href="/plan">Plan du site</a></main></body></html>`;
  writeSnapshot(root, wholeCapture(id, dom, {}, { url, ...meta }));
};
/** The captures on disk, read by an audit whose sample a scan recorded, the configuration declares, or both. */
function audited(sample: Entry[], by: "scan" | "config" | "both" = "both", journeys?: JourneyRecord[]): AuditResult {
  if (by !== "scan") writeFileSync(join(root, ".ultra11yrc.json"), JSON.stringify({ sample: { pages: sample } }));
  const audit = journeys ? auditCaptures(root, journeys) : auditCaptures(root);
  if (by !== "config") audit.scope.sample = { pages: sample } as AuditResult["scope"]["sample"];
  audit.scope.collection = buildCollection(audit, root);
  return audit;
}
const required = (a: AuditResult): string[] => samplePages(pagesOf(a)).map((p) => p.id);

describe("two entries at one address", () => {
  it.each([
    ["guest", {}, "member"],
    ["member", { auth: true }, "guest"],
  ])("the capture of %s does not stand for the other, and no rate is published without it", (id, meta, left) => {
    capture(id, ACCOUNT, meta);
    const audit = audited([GUEST, MEMBER]);
    expect(required(audit).sort()).toEqual(["guest", "member"]);
    expect(uncollectedPages(audit)).toEqual([left]);
    const r = review(audit, root, answered);
    expect(conformityStatus(r.audit, "rgaa")).toMatchObject({ status: "unavailable", pendingPages: [left] });
  });

  it.each(["scan", "config"] as const)("the missing one is named whoever declared it (%s)", (by) => {
    capture("guest", ACCOUNT);
    expect(uncollectedPages(audited([GUEST, MEMBER], by))).toEqual(["member"]);
  });

  it("both captured, nothing is missing and both are pages", () => {
    capture("guest", ACCOUNT);
    capture("member", ACCOUNT, { auth: true });
    const audit = audited([GUEST, MEMBER]);
    expect(required(audit).sort()).toEqual(["guest", "member"]);
    expect(uncollectedPages(audit)).toEqual([]);
  });

  it("a capture under an id of its own goes to the entry of its session", () => {
    capture("compte", ACCOUNT, { auth: true });
    const audit = audited([GUEST, MEMBER]);
    expect(uncollectedPages(audit)).toEqual(["guest"]);
    expect(required(audit).sort()).toEqual(["compte", "guest"]);
  });
});

describe("what already stood for an entry still does", () => {
  it("a capture at its address, under another id", () => {
    capture("home", HOME);
    const audit = audited([{ id: "accueil", name: "Accueil", url: HOME }]);
    expect(uncollectedPages(audit)).toEqual([]);
    expect(required(audit)).toEqual(["home"]);
  });

  it("a capture under its id, at the address it was redirected to", () => {
    capture("accueil", "https://example.test/fr/");
    const audit = audited([{ id: "accueil", name: "Accueil", url: HOME }]);
    expect(uncollectedPages(audit)).toEqual([]);
    expect(required(audit)).toEqual(["accueil"]);
  });

  it("a capture that says nothing of its session, where a single entry is at its address", () => {
    capture("compte", ACCOUNT);
    const audit = audited([MEMBER]);
    expect(uncollectedPages(audit)).toEqual([]);
    expect(required(audit)).toEqual(["compte"]);
  });

  it("an entry the configuration renamed since the scan", () => {
    capture("home", HOME);
    const audit = audited([{ id: "accueil", name: "Accueil", url: HOME }], "config");
    audit.scope.sample = { pages: [{ id: "index", name: "Index", url: HOME }] } as AuditResult["scope"]["sample"];
    expect(uncollectedPages({ ...audit, scope: { ...audit.scope, collection: buildCollection(audit, root) } })).toEqual([]);
  });
});

describe("what stands for no entry", () => {
  it("a state a journey recorded at its address", () => {
    const state = "menu-01-click";
    capture(state, HOME, { runner: "journey", journey: { name: "menu", step: 1, action: "click", keyboard: true } });
    const journey = {
      name: "menu",
      file: "menu.json",
      keyboard: true,
      status: "done",
      steps: [{ n: 1, action: "click", label: "click", status: "done", page: state }],
    };
    const audit = audited([{ id: "accueil", name: "Accueil", url: HOME }], "both", [journey as JourneyRecord]);
    expect(uncollectedPages(audit)).toEqual(["accueil"]);
    expect(pagesOf(audit).map((p) => [p.id, p.kind, p.parent])).toEqual([
      ["accueil", undefined, undefined],
      [state, "journey-state", "accueil"],
    ]);
  });

  it("a capture of another session, or of another view of the same address", () => {
    const at = (id: string, url: string, auth?: boolean) => ({ id, url, ...(auth !== undefined ? { auth } : {}) });
    expect(matchSample([at("member", ACCOUNT, true)], [at("compte", ACCOUNT, false)]).size).toBe(0);
    expect(matchSample([at("b", `${HOME}#/b`)], [at("a", `${HOME}#/a`)]).size).toBe(0);
    // A fragment only one of them has is a place in the page.
    expect([...matchSample([at("b", `${HOME}#b`)], [at("a", HOME)])]).toEqual([["b", "a"]]);
  });
});

// AN APPLICATION THAT ROUTES IN THE FRAGMENT has one page per route, all at one address to whoever
// drops what follows the `#`.
describe("the page a journey state is a state of", () => {
  const ROUTES = ["basket", "checkout"] as const;
  const at = (route: string): string => `${HOME}#/${route}`;
  const journey = (...steps: string[]): JourneyRecord =>
    ({
      name: "pay",
      file: "pay.json",
      keyboard: true,
      status: "done",
      steps: steps.map((page, i) => ({ n: i + 1, action: "click", label: "click", status: "done", page })),
    }) as JourneyRecord;
  const step = (n: number, url: string): string => {
    const id = `pay-0${n}-click`;
    capture(id, url, { runner: "journey", journey: { name: "pay", step: n, action: "click", keyboard: true } });
    return id;
  };
  const parents = (a: AuditResult) => [
    Object.fromEntries(pagesOf(a).flatMap((p) => (p.kind === "journey-state" ? [[p.id, p.parent]] : []))),
    Object.fromEntries(a.scope.collection!.entries.flatMap((e) => (e.state === "initial" ? [] : [[e.page, e.parent]]))),
  ];

  it("is the one at its own route, whichever was captured first", () => {
    for (const route of ROUTES) capture(route, at(route));
    const state = step(1, at("checkout"));
    const audit = audited([], "scan", [journey(state)]);
    for (const found of parents(audit)) expect(found).toEqual({ [state]: "checkout" });
  });

  it("is nobody's when its address does not say which route it is", () => {
    for (const route of ROUTES) capture(route, at(route));
    const state = step(1, HOME);
    const audit = audited([], "scan", [journey(state)]);
    for (const found of parents(audit)) expect(found).toEqual({ [state]: undefined });
  });

  it("is the only page there when one of the two says no route, and one at another place of it", () => {
    capture("home", HOME);
    const states = [step(1, at("home")), step(2, `${HOME}#main`)];
    const audit = audited([], "scan", [journey(...states)]);
    for (const found of parents(audit)) expect(found).toEqual(Object.fromEntries(states.map((s) => [s, "home"])));
  });

  it("gives its failure to that page, and to no other", () => {
    for (const route of ROUTES) capture(route, at(route));
    const state = step(1, at("checkout"));
    const audit = audited([], "scan", [journey(state)]);
    const finding = {
      ...audit.findings[0]!,
      ruleId: "agent:6.1",
      criteriaId: "6.1",
      file: `.ultra11y/pages/${state}/dom.html`,
      page: state,
      message: "Unclear.",
    };
    audit.findings.push(finding);
    audit.packAdjudication = { standard: "rgaa", criteria: [{ id: "6.1", status: "NC", justification: "Unclear.", findings: [finding], decidedBy: "agent" }] };
    const on = Object.fromEntries(
      derivePages(audit, pagesOf(audit)).map((p) => [p.id, finalVerdicts(pageView(audit, p), "rgaa", p.id).find((v) => v.id === "6.1")!.status]),
    );
    expect([on.checkout, on.basket]).toEqual(["NC", "manual"]);
  });
});

// ONE ADDRESS READ SIGNED IN AND SIGNED OUT is two pages, and what is found in one session says nothing
// of the other.
describe("the session of a capture says which page of an address it is of", () => {
  const FIELD = '<form><label for="amount">Montant</label><input id="amount" type="text" onchange="total()"></form>';
  const write = (id: string, meta: Record<string, unknown> = {}, over: Parameters<typeof wholeCapture>[2] = {}): void => {
    const dom = `<html lang="fr"><head><title>${id}</title></head><body><main><h1>${id}</h1>${FIELD}</main></body></html>`;
    writeSnapshot(root, wholeCapture(id, dom, over, { url: ACCOUNT, ...meta }));
  };
  const STATE = "pay-01-click";
  const PAY = {
    name: "pay",
    file: "pay.json",
    keyboard: true,
    status: "done",
    steps: [{ n: 1, action: "click", label: "click", status: "done", page: STATE }],
  } as JourneyRecord;
  const replay = (auth?: boolean, over?: Parameters<typeof wholeCapture>[2]): void =>
    write(STATE, { runner: "journey", journey: { name: "pay", step: 1, action: "click", keyboard: true }, ...(auth === undefined ? {} : { auth }) }, over);
  const OUT = { ...GUEST, auth: false };
  /** The page the scope and the collection give the state to. */
  const parents = (a: AuditResult) => [pagesOf(a).find((p) => p.id === STATE)!.parent, a.scope.collection!.entries.find((e) => e.page === STATE)!.parent];

  it.each([
    ["signed in, whoever is declared first", true, [OUT, MEMBER], "member"],
    ["signed in, beside a page that says nothing of its session", true, [GUEST, MEMBER], "member"],
    ["signed out", false, [MEMBER, OUT], "guest"],
    ["said of neither, beside one page", undefined, [MEMBER], "member"],
    ["signed in, where only the page signed out is declared", true, [OUT], undefined],
    ["said of neither, beside both", undefined, [OUT, MEMBER], undefined],
  ] as const)("a state of a journey %s", (_, auth, sample, expected) => {
    for (const p of sample) write(p.id, "auth" in p ? { auth: p.auth } : {});
    replay(auth);
    const audit = audited([...sample], "both", [PAY]);
    expect(parents(audit)).toEqual([expected, expected]);
    const label = pageLabel(pagesOf(audit).find((p) => p.id === STATE)!, "fr");
    expect(label.includes("rattaché à aucune page")).toBe(expected === undefined);
  });

  it("its failures are charged to that page, and to none where none can be named", () => {
    const charged = (audit: AuditResult): Record<string, number> => {
      const finding = {
        ...audit.findings[0]!,
        ruleId: "agent:6.1",
        criteriaId: "6.1",
        file: `.ultra11y/pages/${STATE}/dom.html`,
        page: STATE,
        message: "Unclear.",
      };
      audit.findings.push(finding);
      return Object.fromEntries(derivePages(audit, pagesOf(audit)).map((p) => [p.id, p.findings.filter((f) => f.ruleId === "agent:6.1").length]));
    };
    write("guest", { auth: false });
    write("member", { auth: true });
    replay(true);
    expect(charged(audited([OUT, MEMBER], "both", [PAY]))).toEqual({ guest: 0, member: 1, [STATE]: 1 });
    replay();
    expect(charged(audited([OUT, MEMBER], "both", [PAY]))).toEqual({ guest: 0, member: 0, [STATE]: 1 });
  });

  it("another capture of the address is of the page of its session, and of no page when it is of neither", () => {
    write("guest", { auth: false });
    write("member", { auth: true });
    write("account-320", { auth: true });
    const audit = audited([OUT, MEMBER]);
    expect(pagesOf(audit).find((p) => p.id === "account-320")).toMatchObject({ kind: "page-state", parent: "member" });
    const alone = audited([OUT]);
    alone.scope.pages = alone.scope.pages!.filter((p) => p.id !== "member");
    const loose = pagesOf(alone).find((p) => p.id === "account-320")!;
    expect([loose.kind, loose.parent, pageLabel(loose, "en")]).toEqual(["page-state", undefined, "account-320 (capture attached to no page)"]);
  });

  it("a field tried signed in is not tried on the page signed out", () => {
    const here = { url: ACCOUNT, title: "Compte", focus: "input#amount" };
    const tried = wholeProbes({
      contexts: [{ journey: "pay", step: 1, action: "input", selector: "input#amount", by: "keyboard", name: "Montant", before: here, after: here }],
    });
    write("guest", { auth: false });
    write("member", { auth: true });
    replay(true, { probes: tried });
    const left = (id: string): unknown => audited([OUT, MEMBER], "both", [PAY]).scope.collection!.entries.find((e) => e.page === id)!.untried;
    expect([left("guest"), left("member")]).toEqual([["input#amount"], undefined]);
  });
});
