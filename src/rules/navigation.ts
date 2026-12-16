// Theme 12 — Navigation + page landmarks (statically-checkable slice).
import type { Doc, El } from "../parse/html.js";
import { ancestors, attr, descendants, elementsByTag, hasAttr } from "../parse/html.js";
import { isIntrinsic } from "../parse/jsx-bridge.js";
import { landmarkName, landmarkZones, redundantLandmarks, shownMainTags } from "../landmarks.js";
import { isHiddenFromAT } from "../name.js";
import { doctypeOf } from "../document-identity.js";
import { type Rule, type RuleFinding, selectorOf, shellBodyInjected } from "./rule.js";

// JSX/SFC: a child component or a `{children}`/`{expr}` child may inject the <main> at
// runtime (a Next.js layout supplies <main> via {children}). Never assert "no main" then.
function contentMaybeInjected(doc: Doc): boolean {
  if (doc.kind === "html") return false;
  return doc.elements.some((e) => e.tag === "slot" || (e.tag !== "#fragment" && !isIntrinsic(e.tag)));
}

/** Visible <main>/role="main" landmarks (aria-hidden ones don't count). */
function mainLandmarks(doc: Doc): El[] {
  return doc.elements.filter((e) => {
    if (attr(e, "aria-hidden") === "true") return false;
    if (e.tag === "main") return true;
    return (attr(e, "role") ?? "").trim().toLowerCase() === "main";
  });
}

/** Visible <nav>/role="navigation" landmarks (aria-hidden ones don't count). */
function navLandmarks(doc: Doc): El[] {
  return doc.elements.filter((e) => {
    if (attr(e, "aria-hidden") === "true") return false;
    if (e.tag === "nav") return true;
    return (attr(e, "role") ?? "").trim().toLowerCase() === "navigation";
  });
}

const skipLinkTargetMissing: Rule = {
  id: "skip-link-target-missing",
  criteria: ["2.4.1"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    const hasName = (id: string): boolean => doc.byId.has(id) || doc.elements.some((e) => attr(e, "name") === id);
    for (const el of doc.elements) {
      if (el.tag !== "a") continue;
      const href = attr(el, "href") ?? "";
      if (!href.startsWith("#") || href === "#") continue;
      let id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        /* keep raw */
      }
      if (hasName(id)) continue;
      out.push({
        criteriaId: "2.4.1",
        el,
        msgId: "skip-link-target-missing",
        params: { href, id },
        // In a JSX/SFC component the target id often lives in a sibling/parent component
        // resolved at composition time (or via --graph). Single-file source can't prove it
        // missing, so flag it provisional rather than a hard NC. Full HTML pages stay firm.
        preliminary: doc.kind !== "html",
      });
    }
    return out;
  },
};

const positiveTabindex: Rule = {
  id: "positive-tabindex",
  criteria: ["2.4.3"],
  severity: "majeur",
  run(doc: Doc): RuleFinding[] {
    const out: RuleFinding[] = [];
    for (const el of doc.elements) {
      if (!hasAttr(el, "tabindex")) continue;
      // HTML parses tabindex with integer rules (parseInt), so "1.5" is a positive 1.
      const ti = Number.parseInt((attr(el, "tabindex") ?? "").trim(), 10);
      if (ti > 0) {
        out.push({
          criteriaId: "2.4.3",
          el,
          msgId: "positive-tabindex",
          params: { value: ti },
        });
      }
    }
    return out;
  },
};

// A full page must expose its primary content in a <main> landmark so AT users can jump
// to it (and skip links have a target). Page-scoped: never runs on fragments/components.
const missingMainLandmark: Rule = {
  id: "missing-main-landmark",
  criteria: ["1.3.1"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    if (mainLandmarks(doc).length > 0) return [];
    if (contentMaybeInjected(doc) || shellBodyInjected(doc)) return []; // <main> may be injected at runtime
    const anchor = elementsByTag(doc, "body")[0] ?? elementsByTag(doc, "html")[0];
    if (!anchor) return [];
    return [
      {
        criteriaId: "1.3.1",
        el: anchor,
        msgId: "missing-main-landmark",
      },
    ];
  },
};

// RGAA 9.2.1 « utilise une balise <main> visible unique »: the test counts <main> TAGS, and only
// those that are shown. A role="main" wrapper is no second <main>, and a <main hidden> is the
// way the standard itself allows several.
//
// Two rules, one per strength of proof, and never both on the same document:
//   • rendered-multiple-main   a capture whose computed styles show at least two <main>, on a page
//                             the criterion applies to. Nothing is left to judge: 9.2 fails.
//   • multiple-main-landmark  a source file, where a stylesheet may hide all but one (the
//                             technical note of 9.2 accepts it), or a page declaring another
//                             doctype than HTML5 (9.2 does not apply): evidence for the judge.
function extraMains(doc: Doc): { mains: El[]; proven: boolean } {
  const mains = shownMainTags(doc);
  const seen = mains.filter((m) => m.shown === "yes");
  const proven = seen.length > 1 && /^\s*<!doctype\s+html\s*(?:(?:system\s+)?["']about:legacy-compat["']\s*)?>/i.test(doctypeOf(doc));
  return { mains: (proven ? seen : mains).map((m) => m.el), proven };
}

const multipleMainLandmark: Rule = {
  id: "multiple-main-landmark",
  criteria: ["1.3.1"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    const { mains, proven } = extraMains(doc);
    if (proven) return [];
    return mains.slice(1).map((el) => ({ criteriaId: "1.3.1", el, msgId: "multiple-main-landmark", params: { count: mains.length } }));
  },
};

const renderedMultipleMain: Rule = {
  id: "rendered-multiple-main",
  criteria: ["1.3.1"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    const { mains, proven } = extraMains(doc);
    if (!proven) return [];
    return mains.slice(1).map((el) => ({ criteriaId: "1.3.1", el, msgId: "rendered-multiple-main", params: { count: mains.length } }));
  },
};

// The same zone exposed twice as `main` or `search`: a role="search" around a role="search" form,
// two search regions nothing tells apart. RGAA 12.6.1 asks that each zone meet ONE of its
// conditions, and a redundant landmark still meets the first: a recommendation, never an NC.
const landmarkRedundant: Rule = {
  id: "landmark-redundant",
  criteria: ["1.3.1"],
  severity: "mineur",
  scope: "page",
  advisory: true,
  run(doc: Doc): RuleFinding[] {
    return redundantLandmarks(doc).map(({ role, el, twin, how }) => {
      const params = { role, zone: selectorOf(el), twin: selectorOf(twin), line: twin.line };
      return how === "nested"
        ? { criteriaId: "1.3.1", el, msgId: "landmark-redundant.nested", params }
        : { criteriaId: "1.3.1", el, msgId: "landmark-redundant.repeated", params };
    });
  },
};

// A full content page whose navigation links sit in a header/aside cluster with NO
// <nav>/role="navigation" landmark anywhere — AT users cannot reach a "navigation" region
// (RGAA 9.2/12.6). Conservative to stay precise: requires a real content page (<main>), a
// DENSE link cluster (≥4 links) inside a single <header>/<aside>, and ZERO nav landmarks.
const NAV_CLUSTER_MIN = 4;

const navLandmarkMissing: Rule = {
  id: "nav-landmark-missing",
  criteria: ["1.3.1"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    if (navLandmarks(doc).length > 0) return []; // a navigation region already exists
    if (mainLandmarks(doc).length === 0) return []; // not a real content page — don't assert
    if (contentMaybeInjected(doc) || shellBodyInjected(doc)) return []; // <nav> may be injected at runtime
    for (const el of doc.elements) {
      if (el.tag !== "header" && el.tag !== "aside") continue;
      const links = descendants(el).filter((d) => d.tag === "a" && hasAttr(d, "href"));
      if (links.length >= NAV_CLUSTER_MIN) {
        return [
          {
            criteriaId: "1.3.1",
            el,
            msgId: "nav-landmark-missing",
            params: { count: links.length, region: el.tag },
          },
        ];
      }
    }
    return [];
  },
};

// ≥2 exposed navigation regions where at least one lacks a distinguishing accessible name — AT
// users cannot tell them apart. Fires only on the unnamed landmark(s); a single unnamed <nav> is
// fine (nothing to disambiguate), one the state hides is not exposed, and a wrapper around the
// same <nav> is the same navigation. On RGAA 12.6 it is evidence only: an unnamed <nav> still has
// the landmark of its nature, and it says nothing about another zone (a search, for instance).
const navLandmarkUnnamed: Rule = {
  id: "nav-landmark-unnamed",
  criteria: ["1.3.1"],
  severity: "mineur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    const navs = landmarkZones(doc, "navigation");
    if (navs.length < 2) return [];
    return navs
      .filter((n) => [n.el, ...n.wrappers].every((e) => landmarkName(doc, e) === undefined && !hasAttr(e, "aria-labelledby")))
      .map(({ el }) => ({ criteriaId: "1.3.1", el, msgId: "nav-landmark-unnamed" }));
  },
};

// ---- 2.4.1 Bypass Blocks: the case where NO mechanism can exist -----------------------
//
// WCAG 2.4.1 is met by ANY of three mechanisms — a heading at the start of the content, a
// landmark around it, or an in-page link to it — or by a control that hides the repeated
// block. Which block is "repeated" is normally a cross-page judgment, so this rule only
// speaks when the page itself marks it: a <nav> landmark followed by real content. It then
// fires only when every mechanism is provably absent from the source:
//   • no exposed heading outside the navigation (a page heading in a <header> counts);
//   • no landmark that could hold the content — main, aside, section, form, search, or the
//     equivalent roles (a hidden one does not count);
//   • no in-page link (`href="#…"`), and no button, disclosure, `aria-controls` or event
//     handler that could hide the navigation or move focus past it.
// Plain HTML pages only: a component's layout supplies headings and landmarks this file
// does not contain. ACT 047fe0, b40fd1, ye5d6e and cf77f2 all fail on such a page.
const CONTENT_LANDMARK_ROLES = new Set(["main", "complementary", "region", "form", "search", "application", "document"]);
const CONTENT_LANDMARK_TAGS = new Set(["main", "aside", "section", "form", "search"]);
const NON_CONTENT_TEXT = new Set(["script", "style", "template", "noscript", "title", "head"]);
const BYPASS_MIN_TEXT = 20;

function roleOf(el: El): string {
  return (attr(el, "role") ?? "").trim().toLowerCase().split(/\s+/)[0] ?? "";
}

/** <nav>/role=navigation and the page-level header/footer: the repeated blocks themselves. */
function isRepeatedBlock(el: El): boolean {
  const role = roleOf(el);
  if (role) return role === "navigation" || role === "banner" || role === "contentinfo";
  return el.tag === "nav" || el.tag === "header" || el.tag === "footer";
}

function couldBypass(el: El): boolean {
  if (el.tag === "a" && (attr(el, "href") ?? "").trim().startsWith("#") && (attr(el, "href") ?? "").trim() !== "#") return true;
  if (el.tag === "button" || el.tag === "details" || el.tag === "summary" || el.tag === "dialog") return true;
  if (el.tag === "input" && ["button", "submit", "reset", "image", "checkbox"].includes((attr(el, "type") ?? "").trim().toLowerCase())) return true;
  if (["button", "link", "switch", "checkbox", "tab"].includes(roleOf(el))) return true;
  if (hasAttr(el, "aria-controls") || hasAttr(el, "aria-expanded") || hasAttr(el, "accesskey")) return true;
  return Object.keys(el.attribs).some((k) => k.startsWith("on"));
}

const bypassBlocksMissing: Rule = {
  id: "bypass-blocks-missing",
  criteria: ["2.4.1"],
  severity: "majeur",
  scope: "page",
  run(doc: Doc): RuleFinding[] {
    if (doc.kind !== "html" || shellBodyInjected(doc)) return [];
    const nav = doc.elements.find((e) => (e.tag === "nav" || roleOf(e) === "navigation") && !isHiddenFromAT(e, doc));
    if (!nav) return [];
    const insideRepeated = (el: El): boolean => [el, ...ancestors(el)].some(isRepeatedBlock);
    for (const el of doc.elements) {
      if (couldBypass(el)) return [];
      if (isHiddenFromAT(el, doc)) continue;
      const role = roleOf(el);
      if (CONTENT_LANDMARK_ROLES.has(role) || (!role && CONTENT_LANDMARK_TAGS.has(el.tag))) return [];
      const heading = role === "heading" || (!role && /^h[1-6]$/.test(el.tag));
      if (heading && ![el, ...ancestors(el)].some((a) => a.tag === "nav" || roleOf(a) === "navigation")) return [];
    }
    // Real content after the navigation, outside every repeated block.
    let text = "";
    for (const el of doc.elements) {
      if (el.start <= nav.end || NON_CONTENT_TEXT.has(el.tag) || isHiddenFromAT(el, doc) || insideRepeated(el)) continue;
      if (ancestors(el).some((a) => NON_CONTENT_TEXT.has(a.tag))) continue;
      for (const c of el.children) if (c.type === "text") text += c.data;
    }
    if (text.replace(/\s+/g, " ").trim().length < BYPASS_MIN_TEXT) return [];
    return [{ criteriaId: "2.4.1", el: nav, msgId: "bypass-blocks-missing" }];
  },
};

export const navigationRules: Rule[] = [
  bypassBlocksMissing,
  skipLinkTargetMissing,
  positiveTabindex,
  missingMainLandmark,
  multipleMainLandmark,
  renderedMultipleMain,
  landmarkRedundant,
  navLandmarkMissing,
  navLandmarkUnnamed,
];
