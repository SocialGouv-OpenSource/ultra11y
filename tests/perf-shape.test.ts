// PERF SHAPE guard. Not a benchmark: absolute timings vary far too much across machines
// and CI runners to assert on. What IS stable is the *shape* of the cost curve — quadratic
// work grows ~16x when the input grows 4x, linear work grows ~4x.
//
// Rather than compare against a fixed threshold (which a loaded runner blows through), each
// suspect curve is measured against a CONTROL curve of ordinary markup taken in the same
// run, on the same machine, under the same load. Machine speed, JIT warm-up and background
// noise cancel out; only a genuinely different complexity class survives.
//
// This is what pins the `label-for-dangling` regression: a full `doc.elements.some(...)`
// scan nested inside the label loop cost 2.0 s at 4k labels and 7.9 s at 8k (O(n^1.83)),
// while ordinary markup stayed linear.
import { describe, it, expect } from "vitest";
import { SUBJECTS, graphicsOf } from "../src/adjudicate-subjects.js";
import { isLink, linkContext, textLink } from "../src/links.js";
import { componentRegions } from "../src/components.js";
import { parseSource } from "../src/parse/source.js";
import { axeTarget } from "../src/rules/rendered.js";
import { buildTickets } from "../src/tickets/grain.js";
import type { AuditResult } from "../src/types.js";
import { runRules } from "../src/rules/registry.js";

const SMALL = 2000;
const LARGE = 8000; // 4x

/** A page with `n` labels whose `for` targets nothing, plus `n` unrelated fields. */
function danglingLabels(n: number): string {
  let h = '<!doctype html><html lang="en"><head><title>t</title></head><body><main>';
  for (let i = 0; i < n; i++) h += `<label for="missing_${i}">L${i}</label><input type="text" name="n${i}">`;
  return `${h}</main></body></html>`;
}

/** A page with `n` ordinary sections — the control curve, comparable in element count. */
function plainMarkup(n: number): string {
  let h = '<!doctype html><html lang="en"><head><title>t</title></head><body><main>';
  for (let i = 0; i < n; i++) h += `<section><h2>H${i}</h2><p>Paragraph ${i}</p><a href="/p${i}">Link ${i}</a></section>`;
  return `${h}</main></body></html>`;
}

/** Median wall time of `runs` audits of `html`, after one discarded warm-up run. */
function timeAudit(html: string, runs = 5): number {
  runRules(parseSource(html, "perf.html")); // warm-up, not measured
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    runRules(parseSource(html, "perf.html"));
    samples.push(performance.now() - t0);
  }
  return samples.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

/** How much the cost multiplies when the input goes from SMALL to LARGE (4x). */
function growth(build: (n: number) => string): number {
  const small = timeAudit(build(SMALL));
  const large = timeAudit(build(LARGE));
  return large / Math.max(small, 1);
}

describe("perf shape — rule execution must not be quadratic in element count", () => {
  it("keeps the dangling-label curve in the same complexity class as ordinary markup", () => {
    const control = growth(plainMarkup);
    const suspect = growth(danglingLabels);
    // Quadratic-vs-linear is a ~4x difference in growth at this input ratio. A 3x limit
    // leaves room for the constant-factor differences between two shapes of markup while
    // still failing loudly on a re-introduced nested scan.
    expect(
      suspect / control,
      `dangling labels grew ${suspect.toFixed(1)}x vs ${control.toFixed(1)}x for ordinary markup (${SMALL} -> ${LARGE} labels)`,
    ).toBeLessThan(3);
  });

  it("keeps the curve of unlabelled sibling fields in the same class (#261)", () => {
    const fields = (n: number) =>
      `<!doctype html><html lang="en"><head><title>t</title></head><body><main>${Array.from({ length: n }, (_, i) => `<input type="text" name="n${i}"><i></i>`).join("")}</main></body></html>`;
    expect(growth(fields) / growth(plainMarkup)).toBeLessThan(3);
  });

  it("keeps the heading outline linear in the number of headings and visual titles (#263)", () => {
    const time = (n: number): number => {
      const sections = Array.from({ length: n }, (_, i) => `<section><h2>H${i}</h2><p>Title ${i} abc</p><p>Paragraph ${i}</p></section>`).join("");
      const doc = parseSource(`<!doctype html><html lang="en"><head><title>t</title></head><body>${sections}</body></html>`, "perf.html");
      let p = 0;
      const css = (el: (typeof doc.elements)[number]) => ({
        display: "block",
        visibility: "visible",
        fontSize: "16px",
        fontWeight: el.tag === "p" && p++ % 2 === 0 ? "700" : "400",
      });
      const styles = new Map(doc.elements.map((el, i) => [i, { i, tag: el.tag, css: css(el) }]));
      const samples = Array.from({ length: 5 }, () => {
        // Fresh maps: what an element exposes is remembered per reading of the capture.
        doc.signals = { styles: new Map(styles) };
        const t0 = performance.now();
        expect(SUBJECTS.headingOutline!([doc]).length).toBe(2 * n + 1);
        return performance.now() - t0;
      });
      return samples.sort((a, b) => a - b)[2]!;
    };
    time(SMALL); // warm-up, not measured
    expect(time(LARGE) / Math.max(time(SMALL), 1)).toBeLessThan(10);
  });

  it("keeps the reading of links linear when one block holds them all (#266)", () => {
    const shapes: Record<string, (i: number) => string> = {
      side: (i) => `<a href="/l${i}">link ${i}</a>`,
      prose: (i) => `word ${i} <a href="/l${i}">link ${i}</a>. `,
      boxes: (i) => `<a href="/l${i}" data-box>link ${i}</a>`,
    };
    const time = (n: number, shape: (i: number) => string, tag: string): number => {
      const html = `<!doctype html><html lang="en"><head><title>t</title></head><body><${tag}>${Array.from({ length: n }, (_, i) => shape(i)).join("")}</${tag}></body></html>`;
      const samples = Array.from({ length: 3 }, () => {
        const doc = parseSource(html, "perf.html");
        const display = (el: (typeof doc.elements)[number]) => (el.tag !== "a" || el.attribs["data-box"] !== undefined ? "block" : "inline");
        doc.signals = { styles: new Map(doc.elements.map((el, i) => [i, { i, tag: el.tag, css: { display: display(el), visibility: "visible" } }])) };
        const t0 = performance.now();
        const links = doc.elements.filter(isLink);
        expect(links.length).toBe(n);
        for (const el of links) {
          linkContext(el, doc);
          textLink(el, doc);
        }
        return performance.now() - t0;
      });
      return samples.sort((a, b) => a - b)[1]!;
    };
    // Links drawn as blocks inside one paragraph are left out: the context of each is then a text of
    // its own, as long as the paragraph.
    for (const [name, shape] of Object.entries(shapes))
      for (const tag of name === "boxes" ? ["main"] : ["main", "p"]) {
        time(SMALL, shape, tag); // warm-up, not measured
        const [small, large] = [time(SMALL, shape, tag), time(LARGE, shape, tag)];
        // Under 50 ms the ratio of two timings is noise; a block read again for each link takes seconds.
        expect(large / Math.max(small, 50), `${name} in <${tag}>: ${small.toFixed(0)} ms, then ${large.toFixed(0)} ms`).toBeLessThan(10);
      }
  });

  it("a listing with a heading over each link is read once, not once for each of them", () => {
    const item = (i: number) => `<li><h2>Title ${i}</h2><a href="/p/${i}">See</a><video src="${i}.mp4"></video></li>`;
    const time = (n: number, captured: boolean): number => {
      const html = `<!doctype html><html lang="en"><head><title>t</title></head><body><ul>${Array.from({ length: n }, (_, i) => item(i)).join("")}</ul></body></html>`;
      const samples = Array.from({ length: 3 }, () => {
        const doc = parseSource(html, "perf.html");
        if (captured) doc.signals = { styles: new Map(doc.elements.map((el, i) => [i, { i, tag: el.tag, css: { display: "block", visibility: "visible" } }])) };
        const t0 = performance.now();
        for (const subject of ["links", "temporalMedia"]) {
          const read = SUBJECTS[subject]!([doc]);
          expect(read.length).toBe(n);
          expect(read.at(-1)!.ev.note).toContain(`="Title ${n - 1}"`);
        }
        return performance.now() - t0;
      });
      return samples.sort((a, b) => a - b)[1]!;
    };
    for (const captured of [false, true]) {
      time(SMALL, captured); // warm-up, not measured
      const [small, large] = [time(SMALL, captured), time(LARGE, captured)];
      expect(large / Math.max(small, 50), `${small.toFixed(0)} ms, then ${large.toFixed(0)} ms`).toBeLessThan(10);
    }
  });

  it("a table with a drawing in each of its rows is read once, not once for each of them", () => {
    const time = (n: number): number => {
      const rows = Array.from({ length: n }, (_, i) => `<tr><td>${i + 10}</td><td><svg><text>${i + 10}</text><text>${i + 11}</text></svg></td></tr>`).join("");
      const samples = Array.from({ length: 3 }, () => {
        const doc = parseSource(`<!doctype html><html lang="en"><head><title>t</title></head><body><table>${rows}</table></body></html>`, "perf.html");
        const t0 = performance.now();
        expect(graphicsOf(doc).length).toBe(n);
        return performance.now() - t0;
      });
      return samples.sort((a, b) => a - b)[1]!;
    };
    const [few, many] = [500, 2000];
    time(few); // warm-up, not measured
    const [small, large] = [time(few), time(many)];
    expect(large / Math.max(small, 20), `${small.toFixed(0)} ms, then ${large.toFixed(0)} ms`).toBeLessThan(10);
  });

  describe("components and groups of defects (#268)", () => {
    const page = (n: number, row: (i: number) => string) =>
      parseSource(
        `<!doctype html><html lang="en"><head><title>t</title></head><body><section>${Array.from({ length: n }, (_, i) => row(i)).join("")}</section></body></html>`,
        "perf.html",
      );
    /** 4x the input, four times the cost give or take: the median of five, after a warm-up. */
    const grows = (work: (n: number) => () => void): number => {
      const time = (n: number): number => {
        const samples = Array.from({ length: 5 }, () => {
          const run = work(n);
          const t0 = performance.now();
          run();
          return performance.now() - t0;
        });
        return samples.sort((a, b) => a - b)[2]!;
      };
      time(SMALL);
      return time(LARGE) / Math.max(time(SMALL), 1);
    };

    it("a table of small action buttons is not read again for each of its rows", () => {
      const row = (i: number) => `<div><p>Row ${i} of the table</p><span><button>a</button><button>b</button></span></div>`;
      expect(
        grows((n) =>
          (
            (doc) => () =>
              void componentRegions(doc, "/")
          )(page(n, row)),
        ),
      ).toBeLessThan(10);
    });

    it("thousands of alike siblings are gathered in one pass", () => {
      expect(
        grows((n) =>
          (
            (doc) => () =>
              void componentRegions(doc, "/")
          )(page(n, () => "<button>a</button>")),
        ),
      ).toBeLessThan(10);
    });

    it("a positional selector costs one reading of the page", () => {
      const find = (n: number) =>
        (
          (doc) => () =>
            expect(axeTarget(doc, { target: [`button:nth-child(${n})`] })?.tag).toBe("button")
        )(page(n, () => "<button>a</button>"));
      expect(grows(find)).toBeLessThan(10);
    });

    it("a cell finds the headers it names in a table of thousands", () => {
      const rule = new Set(["headers-attr-dangling"]);
      const table = (n: number) =>
        `<!doctype html><html lang="en"><head><title>t</title></head><body><table><tr><th id="a">A</th></tr>${'<tr><td headers="a">1</td></tr>'.repeat(n)}</table></body></html>`;
      const read = (n: number) =>
        (
          (doc) => () =>
            void expect(runRules(doc, rule)).toEqual([])
        )(parseSource(table(n), "perf.html"));
      expect(grows(read)).toBeLessThan(10);
    });

    it("a defect finds its form among thousands", () => {
      const audit = (n: number) => {
        const regions = Array.from({ length: n }, (_, i) => ({
          kind: "form",
          key: `f${i}`,
          locator: `form#f${i}`,
          basis: "declared",
          start: i * 10,
          end: i * 10 + 9,
          line: 1,
          endLine: 1,
        }));
        const findings = regions.flatMap((r) =>
          [1, 2].map((k) => ({
            ruleId: "x",
            criteriaId: "1.1.1",
            file: "a.html",
            line: 1,
            col: 1,
            selectorHint: "i",
            severity: "majeur",
            message: "",
            remediation: "",
            snippet: "",
            sourceStart: r.start + k,
            sourceEnd: r.start + k + 1,
          })),
        );
        return {
          tool: "ultra11y",
          standard: "wcag",
          version: "0",
          schemaVersion: 2,
          date: "2026-01-01",
          guidelines: [],
          residualRisks: [],
          automaticPassRatePct: 0,
          scope: { inputs: [], files: 1, components: { "a.html": regions } },
          criteria: [{ id: "1.1.1", guideline: "1.1", status: "NC", findings }],
          findings,
        } as unknown as AuditResult;
      };
      const tickets = (n: number) =>
        (
          (a) => () =>
            void expect(buildTickets(a, { grain: "component", standard: "wcag", lang: "en" }).tickets).toHaveLength(n)
        )(audit(n));
      expect(grows((n) => tickets(n / 4))).toBeLessThan(10);
    });
  });

  it("keeps ordinary markup itself sub-quadratic", () => {
    const g = growth(plainMarkup);
    expect(g, `4x the markup cost ${g.toFixed(1)}x the time`).toBeLessThan(10);
  });
});
