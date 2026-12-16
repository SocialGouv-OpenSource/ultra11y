// RGAA 3.1, INFORMATION BY COLOUR ALONE (#265). The judge of 3.1 used to be asked whether a state
// was « also given by text, shape or position » with nothing to answer it, and an sr-only text was
// shown to it as the text of the element. It is now handed what the capture measured: the element
// against its peers, and against itself in another state of the page. Every case has its
// counter-example, and none of them is a verdict: what the colour means is not in a style.
import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { buildAdjudicationWorklist } from "../src/adjudicate.js";
import { harvestSubjects, SUBJECTS, subjectsForPackCriterion } from "../src/adjudicate-subjects.js";
import { runAudit } from "../src/audit.js";
import { colourGroups } from "../src/colour-alone.js";
import { parseSource } from "../src/parse/source.js";
import type { Doc } from "../src/parse/html.js";
import { runRules } from "../src/rules/registry.js";

type Css = Record<string, string>;
type Box = [x: number, y: number, w: number, h: number];
interface State {
  body: string;
  /** Computed styles by class or tag, in this order. */
  css?: Record<string, Css>;
  /** Boxes by id. */
  boxes?: Record<string, Box>;
  rules?: { selector: string; decls: Css; media?: string }[] | null;
  page?: string;
}

const RED = "rgb(176, 0, 32)";
const GREEN = "rgb(0, 110, 50)";
const GREY = "rgb(217, 217, 217)";
const bg = (backgroundColor: string): Css => ({ backgroundColor });
const border = (colour: string, width = "2px"): Css =>
  Object.fromEntries(
    ["Top", "Right", "Bottom", "Left"].flatMap((s) => [
      [`border${s}Style`, "solid"],
      [`border${s}Width`, width],
      [`border${s}Color`, colour],
    ]),
  );
const BASE: Css = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  position: "static",
  color: "rgb(0, 0, 0)",
  backgroundColor: "rgba(0, 0, 0, 0)",
  backgroundImage: "none",
  borderRadius: "0px",
  transform: "none",
  clipPath: "none",
  fontSize: "16px",
  fontWeight: "400",
};
const SR_ONLY: Css = { position: "absolute", overflowX: "hidden", overflowY: "hidden" };

function state({ body, css = {}, boxes = {}, rules = [], page = "accueil" }: State): Doc {
  const doc = parseSource(`<!doctype html><html lang="fr"><head><title>T</title></head><body>${body}</body></html>`, `${page}/dom.html`);
  doc.capture = { v: 1, page, url: "https://x.example/" };
  const classes = (i: number): string[] => [doc.elements[i]!.tag, ...(doc.elements[i]!.attribs.class ?? "").split(/\s+/)];
  doc.signals = {
    styles: new Map(
      doc.elements.map((e, i) => [
        i,
        { i, tag: e.tag, css: Object.assign({}, BASE, e.tag === "body" ? bg("rgb(255, 255, 255)") : {}, ...classes(i).map((c) => css[c] ?? {})) },
      ]),
    ),
    boxes: new Map(
      doc.elements.map((e, i) => {
        const [x, y, w, h] = boxes[e.attribs.id ?? ""] ?? (classes(i).includes("sr-only") ? [0, 0, 1, 1] : [0, 0, 1000, 1000]);
        return [i, { i, tag: e.tag, x, y, w, h }];
      }),
    ),
    css: { v: 1, rules: rules ?? [], unreadable: rules === null ? 1 : 0 },
  } as unknown as Doc["signals"];
  return doc;
}
const notes = (...states: State[]): string[] => SUBJECTS.colourState!(states.map(state)).map((x) => x.ev.note ?? "");
const only = (...states: State[]): string => {
  const all = notes(...states);
  expect(all).toHaveLength(1);
  return all[0]!;
};

/** Three dots in a row, the first of them current. */
const dots = (over: Partial<State> & { current?: string; inside?: string } = {}): State => ({
  body: `<div><button id="d1" class="dot active" ${over.current ?? ""}>${over.inside ?? ""}</button><button id="d2" class="dot"></button><button id="d3" class="dot"></button></div>`,
  boxes: { d1: [0, 0, 24, 24], d2: [30, 0, 24, 24], d3: [60, 0, 24, 24], ...over.boxes },
  css: { dot: bg(GREY), active: bg(RED), ...over.css },
  ...(over.rules !== undefined ? { rules: over.rules } : {}),
});

describe("the pagination dots of a carousel", () => {
  it("says that nothing but the colour tells the current dot", () => {
    const note = only(dots());
    expect(note).toContain(`differs from its 2 peers in another state by its COLOUR ONLY (background ${RED} instead of ${GREY})`);
    expect(note).not.toContain("does not record");
  });

  it("an ARIA state or an sr-only text changes nothing to it, and is not shown as visible text", () => {
    const note = only(dots({ current: 'aria-current="true"', inside: '<span class="sr-only">Diapositive 1, en cours</span>', css: { "sr-only": SR_ONLY } }));
    expect(note).toContain("COLOUR ONLY");
    expect(note).toContain('visible text=""');
    expect(note).not.toContain("en cours");
    expect(note).toContain("An aria-* state or a hidden text is NOT a visual cue");
  });

  for (const [what, over, cue] of [
    ["a larger dot", { boxes: { d1: [0, 0, 48, 24] } }, "size 48×24px instead of 24×24px"],
    [
      "a square among discs",
      { css: { dot: { ...bg(GREY), borderRadius: "50%" }, active: { ...bg(RED), borderRadius: "0px" } } },
      "corner radius 0px instead of 50%",
    ],
    ["a border", { css: { active: { ...bg(RED), ...border("rgb(0, 0, 0)") } } }, "border top 2px solid"],
    ["a raised dot", { boxes: { d1: [0, -10, 24, 24] } }, "a position out of the line of the others"],
    ["a visible number", { inside: "1" }, undefined],
    ["an icon", { inside: '<svg class="i"><path d="M0 0h4"/></svg>' }, "a <svg> on one of the two only"],
    ["a pseudo-element", { rules: [{ selector: ".active::after", decls: { content: '"✓"' } }] }, "a pseudo-element on one of the two only"],
  ] as [string, Parameters<typeof dots>[0], string | undefined][])
    it(`does not overlook ${what}`, () => {
      const note = only(dots(over));
      expect(note).not.toContain("COLOUR ONLY");
      expect(note).toContain(cue ?? 'its visible text ("1" / "")');
      if (cue) expect(note).toContain("something other than colour");
    });

  it("a border of the colour of the dot, or of the page, is not a border anyone sees", () => {
    const white = "rgb(255, 255, 255)";
    expect(only(dots({ css: { dot: { ...bg(GREY), ...border(white) }, active: { ...bg(RED), ...border(RED) } } }))).toContain("COLOUR ONLY");
  });

  it("stays unsettled where the capture could not look", () => {
    const unread = only(dots({ rules: null }));
    expect(unread).toContain("NOT SETTLED by the capture");
    expect(unread).toContain("a pseudo-element may be drawn");
    expect(only(dots({ rules: [{ selector: ".active::after", decls: { content: '"✓"' }, media: "(min-width: 60em)" }] }))).toContain("NOT SETTLED");
    expect(only(dots({ css: { active: { ...bg(RED), backgroundImage: "url(on.svg)" } } }))).toContain("the background images differ");
    expect(only(dots({ css: { active: { ...bg(RED), outlineStyle: "solid", outlineWidth: "3px", outlineColor: RED } } }))).toContain("or only the focus?");
  });

  it("names the shapes an older capture does not hold", () => {
    const doc = state(dots());
    for (const s of doc.signals!.styles!.values()) for (const k of ["borderRadius", "transform"]) delete s.css[k];
    expect(SUBJECTS.colourState!([doc])[0]!.ev.note).toContain("this capture does not record: corner radius, transform");
  });

  it("compares the same dot between two states of the page", () => {
    const next: State = {
      ...dots(),
      page: "suivante",
      body: dots().body.replace("dot active", "dot").replace('id="d2" class="dot"', 'id="d2" class="dot active"'),
    };
    const [first, second] = notes(dots(), next);
    expect(first).toContain('this same element differs from itself in the state "suivante" by its COLOUR ONLY');
    expect(second).toContain('in the state "accueil" by its COLOUR ONLY');
    const wide = notes(dots({ boxes: { d1: [0, 0, 48, 24] } }), next);
    expect(wide[0]).toContain('this same element differs from itself in the state "suivante" by something other than colour: size 48×24px');
  });

  it("finds the same element again by its id, wherever the other state puts it, and never takes another one for it", () => {
    const page = (name: string, body: string): State => ({
      body: `<main>${body}</main>`,
      page: name,
      css: { button: bg(GREY), active: bg(RED), other: bg(GREEN) },
    });
    const own = (a: string, b: string): string => notes(page("accueil", a), page("suivante", b))[0]!;
    const SAVE = '<button id="save" class="active">A</button>';
    const ALERT = '<button id="alert" class="other">A</button>';
    // An element inserted before it takes its place.
    const moved = own(SAVE, `${ALERT}<button id="save">A</button>`);
    expect(moved).toContain(`this same element differs from itself in the state "suivante" by its COLOUR ONLY (background ${RED} instead of ${GREY})`);
    expect(moved).not.toContain(GREEN);
    // Nothing but another element at its place, whether its id differs or it has none.
    expect(own(SAVE, ALERT)).toContain("nothing to compare it with");
    expect(own(SAVE, '<button class="other">A</button>')).toContain("nothing to compare it with");
    expect(own('<button class="active">A</button>', ALERT)).toContain("nothing to compare it with");
    // An id held twice tells no element apart: the place does, when it carries the same one.
    expect(own(SAVE, '<button id="save">A</button><button id="save" class="other">A</button>')).toContain(`(background ${RED} instead of ${GREY})`);
    // Without an id, the place is all there is.
    expect(own('<button class="active">A</button>', "<button>A</button>")).toContain("this same element differs from itself");
  });

  it("says when there is nothing to compare with, and when no colour gives the state", () => {
    expect(only({ body: '<p id="a" class="is-active">Ouvert</p>' })).toContain("nothing to compare it with");
    expect(only(dots({ css: { active: bg(GREY) } }))).toContain("no colour gives the state here");
  });
});

describe("red and green badges", () => {
  const rows = (a: string, b: string, css: Record<string, Css> = {}): State => ({
    body: `<table><tr><td>Dossier A</td><td><span id="b1" class="badge badge--success">${a}</span></td></tr><tr><td>Dossier B</td><td><span id="b2" class="badge badge--error">${b}</span></td></tr></table>`,
    boxes: { b1: [200, 0, 16, 16], b2: [200, 40, 16, 16] },
    css: { "badge--success": bg(GREEN), "badge--error": bg(RED), ...css },
  });

  it("with labels, the text is put forward: the judge reads whether it says the status", () => {
    const [note] = notes(rows("Accepté", "Refusé"));
    expect(note).not.toContain("COLOUR ONLY");
    expect(note).toContain("Accepté");
    expect(note).toContain("Refusé");
    expect(note).toContain("does the text say the state, or only name the element?");
  });

  it("with the same letter in each, only the names of the rows differ, and the judge is told so", () => {
    expect(notes(rows("●", "●"))[0]).toContain('visible text ("Dossier A ●" / "Dossier B ●")');
  });

  it("without any state in the markup, the dots are found by their drawing", () => {
    const body = '<ul><li><i id="b1" class="dot g"></i> Dossier A</li><li><i id="b2" class="dot r"></i> Dossier B</li></ul>';
    const boxes: State["boxes"] = { b1: [0, 0, 12, 12], b2: [0, 30, 12, 12] };
    const note = only({ body, boxes, css: { g: bg(GREEN), r: bg(RED) } });
    expect(note).toContain("2 <i> of the same size, border and drawing, set apart by their COLOUR ONLY (2 colours)");
    expect(note).toContain('visible text beside them: "Dossier A", "Dossier B"');
    // Another shape for one of them, or one colour for both: nothing to raise.
    expect(notes({ body, boxes, css: { g: bg(GREEN), r: { ...bg(RED), borderRadius: "50%" } } })).toEqual([]);
    expect(notes({ body, boxes, css: { g: bg(GREEN), r: bg(GREEN) } })).toEqual([]);
  });
});

describe("a long list of indicators", () => {
  const list = (n: number, colour: (i: number) => string): Doc => {
    const rows = Array.from({ length: n }, (_, i) => `<li><span id="s${i}" class="${colour(i)}"></span> Tâche</li>`);
    const doc = state({
      body: `<ul>${rows.join("")}</ul>`,
      boxes: Object.fromEntries(rows.map((_, i) => [`s${i}`, [0, i * 20, 10, 10] as Box])),
      css: { g: bg(GREEN), r: bg(RED) },
    });
    return doc;
  };
  /** How many times the page is read: styles looked up, and elements asked for their state. */
  const work = (doc: Doc): { reads: number; asked: number; groups: string[] } => {
    const styles = doc.signals!.styles!;
    const get = styles.get.bind(styles);
    let reads = 0;
    let asked = 0;
    styles.get = (i) => {
      reads++;
      return get(i);
    };
    const groups = colourGroups(doc, () => {
      asked++;
      return false;
    }).map((g) => g.note);
    return { reads, asked, groups };
  };

  it.each([
    ["of one colour", () => "g", 0],
    ["of two colours", (i: number) => (i % 2 ? "g" : "r"), 1],
    ["all alike but the last", (i: number) => (i % 400 === 399 ? "r" : "g"), 1],
  ])("%s is read in proportion to its length", (_name, colour, groups) => {
    const small = work(list(400, colour));
    const large = work(list(1600, colour));
    expect(small.groups).toHaveLength(groups);
    expect(large.groups).toHaveLength(groups);
    if (groups) expect(large.groups[0]).toContain("1600 <span>");
    expect(large.asked).toBeLessThan(2 * 1600 * 3);
    expect(large.reads).toBeLessThan(small.reads * 5);
  });

  it("marks with peers of their own are still compared with them", () => {
    const doc = state({
      body: '<ul><li><i id="a1" class="g"></i></li><li><i id="b1" class="g"></i><i id="b2" class="r"></i></li><li><i id="c1" class="g"></i></li></ul>',
      boxes: { a1: [0, 0, 10, 10], b1: [0, 20, 10, 10], b2: [12, 20, 10, 10], c1: [0, 40, 10, 10] },
      css: { g: bg(GREEN), r: bg(RED) },
    });
    const [group, ...others] = colourGroups(doc, () => false);
    expect(others).toEqual([]);
    expect(group!.note).toContain("2 <i> of the same size, border and drawing, set apart by their COLOUR ONLY (2 colours)");
  });
});

describe("a chart and its legend", () => {
  const chart: State = {
    body: `<figure><svg id="c"><path class="s1" d="M0 0"/><path class="s2" d="M0 9"/></svg><ul><li><i id="k1" class="s1b"></i> 2024</li><li><i id="k2" class="s2b"></i> 2025</li></ul></figure>`,
    boxes: { c: [0, 0, 600, 300], k1: [0, 310, 12, 12], k2: [0, 330, 12, 12] },
    css: { s1: { fill: "none", stroke: RED }, s2: { fill: "none", stroke: GREEN }, s1b: bg(RED), s2b: bg(GREEN) },
  };
  const rgaa31 = (s: State): string[] => harvestSubjects(subjectsForPackCriterion("rgaa", "3.1", ["1.3.1", "1.4.1"]), [state(s)]).map((x) => x.ev.note ?? "");

  it("the legend names the colours, which does not identify the series in the chart", () => {
    expect(rgaa31(chart).find((n) => n.includes("COLOUR ONLY"))).toContain("NOT which series is which in the chart");
  });

  it("the chart is asked about its colours, not about its alternative", () => {
    const note = (s: State): string | undefined => rgaa31(s).find((n) => n.startsWith("<svg>"));
    expect(note(chart)).toContain("2 shape(s), 2 colour(s), 0 with a pattern or a dashed line, 0 <text>");
    expect(note(chart)).toContain("is each ALSO told by a visible label, a pattern, a shape or a position?");
    expect(note(chart)).not.toContain("is an alternative given");
    expect(note({ ...chart, css: { ...chart.css, s2: { fill: "none", stroke: GREEN, strokeDasharray: "4px, 2px" } } })).toContain(
      "1 with a pattern or a dashed line",
    );
  });
});

describe("a decoration without information", () => {
  const decoration: State = {
    body: '<div><span id="p1" class="bar b1"></span><span id="p2" class="bar b2"></span></div>',
    boxes: { p1: [0, 0, 40, 4], p2: [44, 0, 40, 4] },
    css: { b1: bg(RED), b2: bg(GREEN) },
  };
  it("is a question, said to be out of 3.1 when the colours mean nothing", () => {
    expect(only(decoration)).toContain("if they are decoration, 3.1 is not concerned");
  });

  it("no rule charges it, nor the dots: the engine gives 1.4.1 a lead and no finding", () => {
    for (const s of [decoration, dots(), dots({ boxes: { d1: [0, 0, 48, 24] } })])
      expect(runRules(state(s)).filter((f) => f.criteriaId === "1.4.1")).toEqual([]);
  });

  it("large coloured blocks are layout, not marks", () => {
    expect(notes({ ...decoration, boxes: { p1: [0, 0, 400, 200], p2: [410, 0, 400, 200] } })).toEqual([]);
  });
});

describe("3.1 is not a contrast", () => {
  it("a colour too close to its background says nothing of 3.1, nor a strong one", () => {
    const faint = only(dots({ css: { dot: bg("rgb(250, 250, 250)"), active: bg("rgb(240, 240, 240)") } }));
    expect(faint).toContain("COLOUR ONLY");
    expect(faint).toContain("a contrast ratio (3.2, 3.3) settles nothing here");
    const charged = runRules(state(dots({ css: { dot: bg("rgb(250, 250, 250)") } }))).map((f) => f.criteriaId);
    expect(charged).toContain("1.4.11");
    expect(charged).not.toContain("1.4.1");
  });
});

describe("the frozen reference, as its judge receives it", () => {
  // Neither capture records a corner radius: they predate it.
  const brief = (variant: string): string[] => {
    const dir = join(import.meta.dirname, "fixtures/rgaa-golden/rendered", variant);
    const item = buildAdjudicationWorklist(runAudit({ inputs: [join(dir, ".ultra11y/pages")] }), { cwd: dir, standard: "rgaa" }).find(
      (i) => i.criteriaId === "3.1",
    );
    return item!.evidence.filter((e) => e.selector === "button.pastille").map((e) => e.note ?? "");
  };

  it("the dots of the defective variant differ by colour only, from each other and between two states", () => {
    const notes = brief("b");
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) expect(note.match(/COLOUR ONLY/g)).toHaveLength(2);
  });

  it("those of the conforming variant also differ by their size, and their sr-only name is not shown as text", () => {
    const notes = brief("a");
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      expect(note).not.toContain("COLOUR ONLY");
      expect(note).toContain("size 48×24px instead of 24×24px");
      expect(note).toContain('visible text=""');
    }
  });
});
