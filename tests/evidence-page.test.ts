// WHAT AN ACTION PROVES, IT PROVES OF THE PAGE IT WAS DONE ON. Two pages of one site often carry the same
// component under the same id: operating the one says nothing of the other. The states of one page, and
// those an application goes through in one document, share what was done in any of them.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { renderJourneys } from "../src/report.js";
import type { ContextObservation, FormObservation, JourneyRecord, JourneyStepRecord } from "../src/types.js";
import { auditCaptures, wholeCapture, wholeProbes, writeSnapshot } from "./complete-capture.js";

const O = "https://example.test";
/** A chart whose points act, a list that a script listens to, and a form that can refuse an entry. */
const page = (h1: string, title = h1): string => `<html lang="fr"><head><title>${title}</title></head><body><main>${h1 && `<h1>${h1}</h1>`}
<svg id="chart" role="img" aria-label="${h1}"><g id="point" role="button" tabindex="0" onclick="montre()"><path/></g></svg>
<select id="tri" onchange="trie()" aria-label="Tri"><option>Un</option></select>
<form id="demande"><label>Courriel * <input id="courriel" type="email" required></label><button id="envoi">Envoyer</button></form></main></body></html>`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "u11y-evidence-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

interface Step {
  url: string;
  /** What the page calls itself. */
  h1?: string;
  title?: string;
  action?: JourneyStepRecord["action"];
  did?: (Pick<ContextObservation, "action" | "selector"> & Partial<ContextObservation>)[];
}
const at = (url: string, title = "Page") => ({ url: O + url, title, focus: "<body>" });
/** A journey through these pages, and what is left to try on each capture. */
function replay(steps: Step[], more: { scan?: string; h1?: string } = {}) {
  const id = (n: number) => `visite-0${n}`;
  const done = steps.map(({ url, title, did = [] }, n) =>
    did.map((o): ContextObservation => ({ journey: "visite", step: n, by: "", name: "", before: at(url, title), after: at(url, title), ...o })),
  );
  steps.forEach(({ url, h1 = "Tableau", title, action = "click" }, n) => {
    const contexts = done[n]!;
    writeSnapshot(
      root,
      wholeCapture(
        id(n),
        page(h1, title),
        { probes: wholeProbes({ contexts }) },
        { runner: "journey", url: O + url, journey: { name: "visite", step: n, action, keyboard: true } },
      ),
    );
  });
  if (more.scan) writeSnapshot(root, wholeCapture("lue", page(more.h1 ?? "Tableau"), {}, { url: O + more.scan }));
  const journey: JourneyRecord = {
    name: "visite",
    file: "visite.json",
    keyboard: true,
    status: "done",
    steps: steps.map(({ action = "click" }, n) => ({ n, action, label: "", status: "done", page: id(n), contexts: done[n]! })),
  };
  const audit = auditCaptures(root, [journey]);
  const entries = audit.scope.collection!.entries;
  const of = (p: string) => {
    const e = entries.find((x) => x.page === p)!;
    return [...(e.untriedGraphics?.functions ?? []), ...(e.untried ?? []), ...(e.untriedForms ?? [])].map((s) => s.split("#")[1]);
  };
  return { steps: steps.map((_, n) => of(id(n))), scan: more.scan ? of("lue") : undefined, audit, journey };
}
function left(...of: Parameters<typeof replay>) {
  const { steps, scan } = replay(...of);
  return { steps, scan };
}
const ALL = ["chart", "tri", "courriel", "demande"];
const refused: FormObservation = {
  selector: "form#demande",
  fields: [{ selector: "input#courriel", name: "Courriel", kind: "email", format: 'type="email"', required: "attribute", invalid: true }],
};
/** The three, done on one page. */
const did = (over: Partial<ContextObservation> = {}): Step["did"] => [
  { action: "activation", selector: "g#point", ...over },
  { action: "selection", selector: "select#tri", ...over },
  { action: "input", selector: "input#courriel", ...over },
  { action: "activation", selector: "button#envoi", form: refused, ...over },
];
const START = { action: "goto" as const };

describe("what was done on one page", () => {
  it("proves nothing of another one that carries the same component", () => {
    const r = left([{ url: "/ventes", ...START }, { url: "/ventes", did: did() }, { url: "/depenses", ...START }, { url: "/depenses" }]);
    expect(r.steps).toEqual([[], [], ALL, ALL]);
  });

  it("stays there when it is what led to the other one, which holds the record of it", () => {
    const from = { before: at("/ventes"), after: at("/depenses") };
    const r = left([
      { url: "/ventes", ...START },
      { url: "/depenses", h1: "Dépenses", did: did(from) },
    ]);
    expect(r.steps).toEqual([[], ALL]);
  });

  it("holds for every capture of that page: the scan's, and the states of a journey", () => {
    const r = left(
      [
        { url: "/ventes", ...START },
        { url: "/ventes#detail", did: did({ before: at("/ventes"), after: at("/ventes#detail") }) },
      ],
      { scan: "/ventes" },
    );
    expect(r).toEqual({ steps: [[], []], scan: [] });
    // Through an address that only says more of where in the page it is.
    expect(left([{ url: "/ventes", ...START, did: did() }], { scan: "/ventes#detail" }).scan).toEqual([]);
  });

  it("is told apart by the route a hash spells out", () => {
    const r = left([{ url: "/#/ventes", ...START, did: did() }, { url: "/#/depenses" }, { url: "/#/ventes" }], { scan: "/" });
    expect(r.steps).toEqual([[], ALL, []]);
    // Which of the two the page without a route is cannot be said.
    expect(r.scan).toEqual(ALL);
  });
});

describe("a page whose address leaves its route unsaid", () => {
  it("is the only one it can be", () => {
    expect(left([{ url: "/#/ventes", ...START, did: did() }], { scan: "/" })).toEqual({ steps: [[]], scan: [] });
  });
});

describe("an application that moves its address as it is used", () => {
  it("keeps what was done in any of its states, as long as it calls itself the same", () => {
    const after = { before: at("/ventes"), after: at("/ventes?annee=2025") };
    const r = left(
      [
        { url: "/ventes", ...START },
        { url: "/ventes?annee=2025", h1: "Ventes 2025", did: did(after) },
        { url: "/ventes?annee=2025&tri=nom", h1: "Ventes 12" },
      ].map((s) => ({ h1: "Ventes", ...s })),
    );
    expect(r.steps).toEqual([[], [], []]);
  });

  it("does not when the query makes it another page, or when a document was loaded in between", () => {
    const states = (h1: string, action: Step["action"]) =>
      left([
        { url: "/app?vue=ventes", h1: "Ventes", ...START, did: did() },
        { url: "/app?vue=depenses", h1, action },
      ]).steps;
    expect(states("Dépenses", "click")).toEqual([[], ALL]);
    expect(states("Ventes", "goto")).toEqual([[], ALL]);
    // A control that loaded the page says it as well as the step does.
    const loaded = { action: "activation" as const, selector: "a#suite", before: at("/app?vue=ventes"), after: at("/app?vue=depenses"), loaded: true as const };
    const r = left([{ url: "/app?vue=ventes", ...START }, { url: "/app?vue=ventes", did: [...did()!, { ...loaded, step: 2 }] }, { url: "/app?vue=depenses" }]);
    expect(r.steps).toEqual([[], [], ALL]);
  });

  it("goes by its title when it has no heading, and by nothing it does not say", () => {
    const states = (title: string) =>
      left([
        { url: "/app?vue=1", h1: "", title: "Ventes", ...START, did: did() },
        { url: "/app?vue=2", h1: "", title },
      ]).steps[1];
    expect(states("Ventes")).toEqual([]);
    expect(states("Dépenses")).toEqual(ALL);
    // No capture shows the page the action was done on.
    const lost = did({ before: at("/app?vue=3"), after: at("/app?vue=2") });
    expect(
      left([
        { url: "/app?vue=1", ...START },
        { url: "/app?vue=2", did: lost },
      ]).steps,
    ).toEqual([ALL, ALL]);
  });
});

describe("a form whose server answers on another page", () => {
  it("has been refused there, and so has the one that was sent", () => {
    const sent = { action: "activation" as const, selector: "button#envoi", step: 1 };
    const r = left([
      { url: "/demande", ...START, did: [{ ...sent, before: at("/demande"), after: at("/envoi"), loaded: true }] },
      { url: "/envoi", did: [{ ...sent, before: at("/envoi"), after: at("/envoi"), form: refused }] },
      { url: "/autre", ...START },
    ]);
    expect(r.steps.map((x) => x.includes("demande"))).toEqual([false, false, true]);
  });
});

describe("the error scenarios of a form", () => {
  const courriel = refused.fields[0]!;
  const sent = (over: Partial<FormObservation["fields"][number]>): Step["did"] => [
    { action: "activation", selector: "button#envoi", form: { ...refused, fields: [{ ...courriel, ...over }] } },
  ];
  const EMPTY = sent({ empty: true });
  const WRONG = sent({});
  /** What the annex lists, and what whoever judges reads, the page of each first. */
  function told(steps: Step[]) {
    const { audit, journey } = replay(steps);
    const annex = renderJourneys({ manifest: "", journeys: [journey] }, "en").filter((l) => l.startsWith("- "));
    const evidence = buildAdjudicationWorklist(audit, { cwd: root, standard: "rgaa" }).find((i) => i.criteriaId === "11.10")!.evidence!;
    const notes = evidence.flatMap((e) => [e.file, ...(e.alsoAt ?? [])].map((at) => [/pages\/([^/]+)/.exec(at)?.[1], e.note ?? ""]));
    return {
      annex: annex.map((l) => l.replace(O, "").replace(/ ; a request.*/, "")),
      run: notes.filter(([, n]) => /error scenarios/.test(n!)).map(([p, n]) => `${p} ${/run: (.*?) ; NOT run/.exec(n!)![1]}`),
      untried: notes.filter(([, n]) => /NO error was ever provoked/.test(n!)).map(([p]) => p),
    };
  }

  it("are those of its page: the same form of another page has its own", () => {
    const r = told([
      { url: "/inscription", ...START, did: EMPTY },
      { url: "/oubli", action: "goto", did: WRONG },
      { url: "/contact", action: "goto" },
    ]);
    expect(r.annex).toEqual([
      "- `/inscription`, `form#demande`: run: mandatory field left empty (Courriel) ; NOT run: wrong format (Courriel), error answered by the server",
      "- `/oubli`, `form#demande`: run: wrong format (Courriel) ; NOT run: mandatory field left empty (Courriel), error answered by the server",
    ]);
    expect(r.run).toEqual(["visite-00 mandatory field left empty (Courriel)", "visite-01 wrong format (Courriel)"]);
    expect(r.untried).toEqual(["visite-02"]);
  });

  it("are those of one form in all the states of its page", () => {
    const r = told([
      { url: "/app?vue=1", h1: "Demande", title: "Demande", ...START, did: EMPTY },
      { url: "/app?vue=1&aide=oui#bas", h1: "Demande", title: "Demande", did: WRONG },
      { url: "/app?vue=1&aide=oui", h1: "Demande", title: "Demande" },
    ]);
    expect(r.annex).toEqual([
      "- `/app?vue=1`, `form#demande`: run: mandatory field left empty (Courriel), wrong format (Courriel) ; NOT run: error answered by the server",
    ]);
    expect(r.run).toEqual(["visite-01 mandatory field left empty (Courriel), wrong format (Courriel)"]);
    expect(r.untried).toEqual([]);
  });

  it("make one question of the form of several pages that answered the same", () => {
    const { audit, journey } = replay([
      { url: "/inscription", ...START, did: WRONG },
      { url: "/oubli", action: "goto", did: WRONG },
      { url: "/contact", action: "goto" },
      { url: "/lettre", action: "goto" },
    ]);
    const evidence = buildAdjudicationWorklist(audit, { cwd: root, standard: "rgaa" }).find((i) => i.criteriaId === "11.10")!.evidence!;
    expect(renderJourneys({ manifest: "", journeys: [journey] }, "en").filter((l) => l.startsWith("- "))).toEqual([
      `- \`${O}/inscription\`, \`${O}/oubli\`, \`form#demande\`: run: wrong format (Courriel) ; NOT run: mandatory field left empty (Courriel), error answered by the server`,
    ]);
    expect(evidence.filter((e) => /error scenarios/.test(e.note ?? ""))).toHaveLength(1);
    expect(evidence.filter((e) => /NO error was ever provoked/.test(e.note ?? ""))).toHaveLength(1);
  });
});
