// The rule registry: the complete static surface of the engine. runRules walks
// every applicable rule over a parsed Doc and returns normalised Findings,
// sorted by source position. Page-scoped rules skip fragments/components.
import { type ExposureProperty, awaitsAnotherState, exposureOf, isCapture } from "../exposure.js";
import type { Doc, El } from "../parse/html.js";
import type { Finding } from "../types.js";
import { type Rule, toFinding, isFullDocument } from "./rule.js";
import { imagesRules } from "./images.js";
import { framesRules } from "./frames.js";
import { scriptsAriaRules } from "./scripts-aria.js";
import { mandatoryRules } from "./mandatory.js";
import { headingsRules } from "./headings.js";
import { tablesRules } from "./tables.js";
import { linksRules } from "./links.js";
import { formsRules } from "./forms.js";
import { navigationRules } from "./navigation.js";
import { multimediaRules } from "./multimedia.js";
import { presentationRules } from "./presentation.js";
import { obsoleteMarkupRules } from "./obsolete-markup.js";
import { colorsRules } from "./colors.js";
import { renderedRules } from "./rendered.js";
import { timingRules } from "./timing.js";
import { pdfRules } from "./pdf.js";

export const ALL_RULES: Rule[] = [
  ...colorsRules,
  ...renderedRules,
  ...imagesRules,
  ...framesRules,
  ...scriptsAriaRules,
  ...mandatoryRules,
  ...headingsRules,
  ...tablesRules,
  ...linksRules,
  ...formsRules,
  ...navigationRules,
  ...multimediaRules,
  ...presentationRules,
  ...obsoleteMarkupRules,
  ...timingRules,
  ...pdfRules,
];

const SEVERITY_ORDER: Record<string, number> = { bloquant: 0, majeur: 1, mineur: 2 };

export function ruleById(id: string): Rule | undefined {
  return ALL_RULES.find((r) => r.id === id);
}

export function ruleIds(): string[] {
  return ALL_RULES.map((r) => r.id);
}

/** What a rule found on an element this state does not expose, though another may. */
export interface Unexplored {
  finding: Finding;
  el: El;
  /** What the rule needs the element to have, and the state does not give it. */
  lacks: ExposureProperty;
}

/** `unexplored` receives the findings set aside because the captured state does not expose their
 *  element: never a defect of that state, and never a proof that the content is sound. */
export function runRules(doc: Doc, only?: Set<string>, unexplored?: Unexplored[]): Finding[] {
  const out: Finding[] = [];
  const fullDoc = isFullDocument(doc);
  // A PDF is not markup: only the document rules read it, and they read nothing else.
  const pdf = doc.kind === "pdf";
  for (const rule of ALL_RULES) {
    if (only && !only.has(rule.id)) continue;
    if ((rule.input === "pdf") !== pdf) continue;
    if (rule.scope === "page" && !fullDoc) continue;
    for (const rf of rule.run(doc)) {
      const finding = toFinding(doc, rule.id, rule.severity, rf, rule.advisory);
      if (!rule.exposure || !isCapture(doc) || exposureOf(rf.el, doc)[rule.exposure] !== "no") out.push(finding);
      else if (awaitsAnotherState(rf.el, doc)) unexplored?.push({ finding, el: rf.el, lacks: rule.exposure });
    }
  }
  out.sort((a, b) => a.line - b.line || a.col - b.col || SEVERITY_ORDER[a.severity]! - SEVERITY_ORDER[b.severity]!);
  return out;
}
