// A PROBE THAT STOPPED HALFWAY MUST NOT SAY IT MEASURED THE PAGE.
//
// `probed` is the field that licenses conformity: `renderedProvesOn` reads it to decide
// whether an empty hit list may be read as « nothing wrong here ». Both walks of the tab ring
// cut themselves short in three ordinary ways — the setup pass stops tagging at
// `maxFocusables`, the wall-clock budget runs out mid-ring, and the hit caps stop the
// recording — and all three used to return their partial result as if it were the whole page,
// after which 2.4.7, 2.4.11 and 2.1.2 were credited for a ring nobody finished crossing.
//
// The vocabulary for saying so already existed: `skipped: { sc, why }[]`, whose own comment
// describes this exact defect. These tests hold the two apart.
import { describe, expect, it } from "vitest";

import { PROBE_DEFAULTS, probeDeadline, probeFocusRing, probeKeyboardTrapRing, runLiveProbes } from "../src/probes.js";

/** A page whose tab ring is a script. `ring[i]` is what the check probe reports after the
 *  i-th Tab: a key, or null when focus is nowhere in the tagged ring. */
function focusPage(count: number, ring: (string | null)[], changed = true, obscured = false) {
  let i = 0;
  return {
    keyboard: {
      press: async (k: string) => {
        if (k === "Tab") i++;
      },
    },
    evaluate: async (expr: string) => {
      if (expr.includes("const focusables")) return count; // setup pass → how many were tagged
      // 2.4.11 — whether a fixed overlay covers the focused component
      if (expr.includes("overlay:")) return obscured ? { key: "k", selector: "#k", html: "<a>", overlay: "header.sticky" } : null;
      if (expr.includes("changed:")) {
        const key = ring[Math.min(i, ring.length) - 1] ?? null;
        return key === null ? null : { key, changed, selector: `#${key}`, html: `<button id="${key}">` };
      }
      return null;
    },
  };
}

/** The same script, in the shape `FOCUS_WHERE_PROBE` returns it. */
function trapPage(count: number, ring: (string | null)[]) {
  let i = 0;
  return {
    keyboard: {
      press: async (k: string) => {
        if (k === "Tab") i++;
      },
    },
    evaluate: async (expr: string) => {
      if (expr.includes("const focusables")) return count;
      const key = ring[Math.min(i, ring.length) - 1] ?? null;
      return key === null ? null : { key, tagged: true, selector: `#${key}`, html: `<button id="${key}">`, segments: 1 };
    },
  };
}

const spent = () => probeDeadline(0);

describe("the focus walk says whether it crossed the whole ring", () => {
  it("is complete when the ring wraps round to an element already visited", async () => {
    const r = await probeFocusRing(focusPage(3, ["a", "b", "c", "a"]));
    expect(r.complete).toBe(true);
    expect(r.why).toBeUndefined();
  });

  it("is INCOMPLETE when the setup pass stopped tagging at the focusable cap", async () => {
    // 120 tagged out of however many the page really has: everything past the cap was never
    // focused, never compared, and nothing said so.
    const r = await probeFocusRing(focusPage(PROBE_DEFAULTS.maxFocusables, ["a", "b", "a"]));
    expect(r.complete).toBe(false);
    expect(r.why ?? "").toMatch(/120/);
  });

  it("is INCOMPLETE when the budget ran out mid-ring", async () => {
    const r = await probeFocusRing(focusPage(50, ["a", "b", "c", "a"]), "", PROBE_DEFAULTS, spent());
    expect(r.complete).toBe(false);
    expect(r.why ?? "").toMatch(/budget|deadline/i);
  });

  it("is INCOMPLETE when the recording caps stopped the walk early", async () => {
    // Every stop fails both questions, so both hit lists fill up and the walk breaks on the
    // caps rather than on the ring closing. Enough was found to fail the page — not enough to
    // clear the forty stops nobody reached.
    const ring = Array.from({ length: 60 }, (_, i) => `k${i}`);
    const r = await probeFocusRing(focusPage(60, ring, false, true));
    expect(r.visible.length).toBe(20);
    expect(r.obscured.length).toBe(20);
    expect(r.complete).toBe(false);
    expect(r.why ?? "").toMatch(/cap/);
  });
});

describe("a ring that comes back before its end", () => {
  /** Tab goes round `ring` for ever, and `left` is what the page says Tab should still stop on. */
  const round = (page: { keyboard: { press(k: string): Promise<void> }; evaluate(expr: string): Promise<unknown> }, left: (seen: string) => string[]) => ({
    ...page,
    evaluate: async (expr: string) => (expr.includes("const been") ? left(/new Set\((\[[^\]]*\])\)/.exec(expr)![1]!) : page.evaluate(expr)),
  });
  const LAPS = ["a", "b", "a", "b", "c", "a"];
  const owed = (seen: string) => (seen.includes('"c"') ? [] : ["button#c"]);

  it("is followed until the control it had missed, by both walks", async () => {
    const focus = await probeFocusRing(round(focusPage(3, LAPS, false), owed));
    expect(focus.visible.map((h) => h.selector)).toEqual(["#a", "#b", "#c"]);
    expect(focus.complete).toBe(true);
    expect((await probeKeyboardTrapRing(round(trapPage(3, LAPS), owed))).complete).toBe(true);
  });

  it("is INCOMPLETE when it never gets there, names the control, and does not spend the whole budget", async () => {
    const ring = Array.from({ length: 400 }, (_, i) => "ab"[i % 2]!);
    let presses = 0;
    const page = round(focusPage(100, ring), owed);
    const press = page.keyboard.press;
    page.keyboard.press = async (k) => {
      presses++;
      await press(k);
    };
    for (const r of [await probeFocusRing(page), await probeKeyboardTrapRing(round(trapPage(100, ring), owed))]) {
      expect(r.complete).toBe(false);
      expect(r.why).toMatch(/never reached \(first: button#c\)/);
    }
    expect(presses).toBeLessThan(20);
  });
});

describe("the keyboard-trap walk says the same thing", () => {
  it("is complete when focus leaves the page at the end of the ring", async () => {
    const r = await probeKeyboardTrapRing(trapPage(3, ["a", "b", "c", null]));
    expect(r.hits).toEqual([]);
    expect(r.complete).toBe(true);
  });

  it("is complete when the ring wraps round", async () => {
    expect((await probeKeyboardTrapRing(trapPage(3, ["a", "b", "c", "a"]))).complete).toBe(true);
  });

  /** Two frames stand between the start of the walk and the end of the page: Tab stops on them, and the
   *  setup tags neither. */
  const framed = (count: number, ring: (string | null)[], left: string[]) => {
    const page = trapPage(count, ring);
    return {
      ...page,
      evaluate: async (expr: string) => {
        if (expr.includes("const been")) return left;
        const at = (await page.evaluate(expr)) as { key: string } | null;
        return at && typeof at === "object" && at.key.startsWith("iframe") ? { ...at, tagged: false } : at;
      },
    };
  };

  it("does not count the frames Tab went through as the controls it never reached", async () => {
    const r = await probeKeyboardTrapRing(framed(2, ["iframe1", "iframe2", null], ["button#trap"]));
    expect(r.complete).toBe(false);
    expect(r.why).toMatch(/never reached \(first: button#trap\)/);
    // Nor as a reason to clear a walk that something else ended.
    let t = 0;
    const late = { out: () => t++ > 2, left: () => 0 } as unknown as ReturnType<typeof probeDeadline>;
    const cut = await probeKeyboardTrapRing(framed(2, ["iframe1", "iframe2", "a"], []), PROBE_DEFAULTS, late);
    expect(cut.complete).toBe(false);
  });

  it("is complete when every control was reached beside them, or when frames are all there is", async () => {
    expect((await probeKeyboardTrapRing(framed(2, ["a", "iframe1", "b", null], []))).complete).toBe(true);
    expect((await probeKeyboardTrapRing(framed(0, ["iframe1", "iframe2", null], []))).complete).toBe(true);
  });

  it("is INCOMPLETE when the setup pass stopped tagging at the cap", async () => {
    const r = await probeKeyboardTrapRing(trapPage(PROBE_DEFAULTS.maxFocusables, ["a", "b", null]));
    expect(r.complete).toBe(false);
  });

  it("is INCOMPLETE when the budget ran out mid-ring", async () => {
    const r = await probeKeyboardTrapRing(trapPage(10, ["a", "b", null]), PROBE_DEFAULTS, spent());
    expect(r.complete).toBe(false);
  });
});

describe("a page that another one replaces under the walk", () => {
  /** Tab goes to `a`, which opens another page: from then on every question is asked of that one. */
  function leaving(count: number, stay: number) {
    let presses = 0;
    return {
      pressed: () => presses,
      keyboard: { press: async () => void presses++ },
      evaluate: async (expr: string): Promise<unknown> => {
        if (expr.includes("const focusables")) return count;
        if (!/__active\(\)/.test(expr)) return null;
        if (presses > stay) return { gone: true };
        return { key: `k${presses}`, tagged: true, changed: true, selector: `#k${presses}`, html: "", segments: 1 };
      },
    };
  }

  it("ends both walks at once, with the reason and no credit", async () => {
    for (const walk of [probeFocusRing, probeKeyboardTrapRing]) {
      const page = leaving(5, 1);
      const r = await walk(page);
      expect(page.pressed(), "not one key more than it takes to see it").toBe(2);
      expect(r.complete).toBe(false);
      expect(r.why).toMatch(/another page took the place/);
    }
  });

  it("is no keyboard trap when it comes while one is being confirmed", async () => {
    const page = leaving(5, 2);
    const evaluate = page.evaluate;
    page.evaluate = async (expr) => {
      const r = await evaluate(expr);
      return r && typeof r === "object" && "key" in r ? { ...r, key: "same" } : r;
    };
    const r = await probeKeyboardTrapRing(page);
    expect([r.hits, r.complete, page.pressed()]).toEqual([[], false, 3]);
  });

  it("leaves the probes that follow unmeasured, rather than measured on the other page", async () => {
    let here = true;
    let tabs = 0;
    let marked = false;
    const page = {
      viewportSize: () => ({ width: 1280, height: 900 }),
      setViewportSize: async () => {},
      addStyleTag: async () => ({}),
      hover: async () => {},
      waitForTimeout: async () => {},
      mouse: { move: async () => {} },
      keyboard: {
        press: async () => {
          tabs++;
          here = marked = false;
        },
      },
      evaluate: async (expr: string) => {
        if (expr === "window.__u11yLent = true") return void (marked = true);
        if (expr.includes("const gone = !window.__u11yLent")) return !marked;
        if (expr.includes("const focusables")) return 4;
        if (/__active\(\)/.test(expr) && !here) return { gone: true };
        return null;
      },
    };
    const r = await runLiveProbes(page, { only: ["2.4.7", "2.1.2", "1.4.13"] });
    expect(tabs).toBe(1);
    expect(r.probed).toEqual([]);
    for (const sc of ["2.4.7", "2.1.2", "1.4.13"]) expect(r.skipped?.find((s) => s.sc === sc)?.why, sc).toMatch(/another page took/);
  });
});

describe("runLiveProbes credits `probed` only for a walk that finished", () => {
  /** A page object complete enough for the whole pass, whose tab ring is capped. */
  function cappedPage() {
    const base = focusPage(PROBE_DEFAULTS.maxFocusables, ["a", "b", "a"]);
    return {
      ...base,
      viewportSize: () => ({ width: 1280, height: 900 }),
      setViewportSize: async () => {},
      addStyleTag: async () => ({}),
      hover: async () => {},
      waitForTimeout: async () => {},
      mouse: { move: async () => {} },
    };
  }

  it("withholds 2.4.7, 2.4.11 and 2.1.2 when the ring was truncated, and says why", async () => {
    const r = await runLiveProbes(cappedPage(), { only: ["2.4.7", "2.4.11", "2.1.2"] });
    expect(r.probed).toEqual([]);
    const skipped = Object.fromEntries((r.skipped ?? []).map((s) => [s.sc, s.why]));
    for (const sc of ["2.4.7", "2.4.11", "2.1.2"]) {
      expect(skipped[sc], `${sc} was neither probed nor explained`).toMatch(/\S/);
    }
  });

  it("still credits them on a page whose ring it crossed whole", async () => {
    const base = focusPage(3, ["a", "b", "c", "a"]);
    const page = {
      ...base,
      viewportSize: () => ({ width: 1280, height: 900 }),
      setViewportSize: async () => {},
      addStyleTag: async () => ({}),
      hover: async () => {},
      waitForTimeout: async () => {},
      mouse: { move: async () => {} },
    };
    const r = await runLiveProbes(page, { only: ["2.4.7", "2.4.11"] });
    expect(r.probed.sort()).toEqual(["2.4.11", "2.4.7"]);
  });
});
