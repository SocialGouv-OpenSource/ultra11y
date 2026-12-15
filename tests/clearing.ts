// What a verdict has to carry to clear a criterion since #242, for the suites that need a conformity
// to exist and are about something else.
import type { AdjudicationItem, Evidence } from "../src/adjudicate.js";
import { INTERACTION, requiredEvidence } from "../src/collection.js";
import type { StandardId } from "../src/standards/index.js";

/** The anchors of a criterion, each cited for every one of its numbered tests. */
export const citing = <T extends Partial<Evidence>>(it: AdjudicationItem, ...anchors: T[]): (T & { tests?: string[] })[] =>
  anchors.map((a) => ({ ...a, ...(it.testIds ? { tests: it.testIds } : {}) }));

/** Can this criterion be cleared from the markup alone? What an audit that read no page has. */
export const markupDecides = (it: AdjudicationItem, standard: StandardId = "rgaa"): boolean =>
  (it.testIds ?? [it.criteriaId]).every((test) => requiredEvidence(standard, test)?.every((need) => need === "dom.html"));

/** Can this criterion be cleared from a page nobody acted on? What a whole capture at rest has. */
export const restDecides = (it: AdjudicationItem, standard: StandardId = "rgaa"): boolean =>
  (it.testIds ?? [it.criteriaId]).every((test) => !requiredEvidence(standard, test)?.some((need) => need.split("|").includes(INTERACTION)));
