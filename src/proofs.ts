// ONE DEFECT, SEVERAL PROOFS (#268).
//
// The engine reads the markup of a page, axe-core and the probes measure the same page in a browser,
// and both report the unnamed button. It is one defect with two proofs: counted once, both named.
//
// WHAT MAKES TWO FINDINGS ONE: the same criterion, the same element of the same capture, and two
// instruments asking the same question of it (AXE_STATIC_TWIN, PROBE_STATIC_TWIN). Two questions
// about one element are two defects, and an element that could not be resolved is never guessed.
//
// Both findings stay in the audit, which records what each instrument said. The fold belongs to the
// projection (src/standards/derive.ts), the one place every grid, count and document reads.
import { AXE_DOCUMENT_RULES, AXE_STATIC_TWIN, PROBE_STATIC_TWIN } from "./axe-map.js";
import { findingId } from "./baseline.js";
import type { DefectProof, Finding, Lang, Severity } from "./types.js";

const RANK: Record<Severity, number> = { bloquant: 0, majeur: 1, mineur: 2 };

/** The engine rules that ask what this measured rule asks. */
function twinsOf(ruleId: string): readonly string[] | undefined {
  if (ruleId.startsWith("axe:")) return AXE_STATIC_TWIN[ruleId.slice(4)];
  return ruleId.startsWith("dyn-") ? PROBE_STATIC_TWIN[ruleId.slice(4)] : undefined;
}

/** The element a finding is about, when it is known: one place in one file. */
const placeOf = (f: Finding): string | undefined => {
  const start = f.element?.start ?? f.sourceStart;
  return start === undefined ? undefined : `${f.file}\0${start}`;
};

const proofOf = (f: Finding): DefectProof => ({ ruleId: f.ruleId, selector: f.selectorHint, message: f.message });

export interface ProofIndex {
  /** A finding another one already states, and the one that states it. */
  statedBy: Map<string, string>;
  /** A finding with the other proofs of its defect. */
  proven: Map<string, Finding>;
}

/** Which findings of an audit are a second proof of another one. */
export function indexProofs(findings: readonly Finding[]): ProofIndex {
  const index: ProofIndex = { statedBy: new Map(), proven: new Map() };
  const measured = findings.filter((f) => twinsOf(f.ruleId));
  if (!measured.length) return index;
  const engine = new Map<string, Finding[]>();
  const put = (key: string, f: Finding): void => {
    const list = engine.get(key);
    if (list) list.push(f);
    else engine.set(key, [f]);
  };
  for (const f of findings) {
    if (twinsOf(f.ruleId)) continue;
    const place = placeOf(f);
    if (place !== undefined) put(place, f);
    put(f.file, f); // a question asked once per page has no element of its own
  }
  for (const m of measured) {
    const place = AXE_DOCUMENT_RULES.has(m.ruleId.slice(4)) ? m.file : placeOf(m);
    const twins = twinsOf(m.ruleId)!;
    const own = place === undefined ? undefined : engine.get(place)?.find((f) => twins.includes(f.ruleId));
    if (!own || index.statedBy.has(findingId(m))) continue;
    // The engine's wording leads, it is translated and located, unless it only recommends what the
    // other instrument proves.
    const measuredLeads = own.advisory === true && !m.advisory;
    const [lead, other] = measuredLeads ? [m, own] : [own, m];
    const id = findingId(lead);
    if (measuredLeads && index.proven.has(id)) continue;
    const known = index.proven.get(id) ?? lead;
    index.statedBy.set(findingId(other), id);
    index.proven.set(id, {
      ...known,
      // As severe as the most severe of its proofs: joining them never lowers a defect.
      severity: !other.advisory && RANK[other.severity] < RANK[known.severity] ? other.severity : known.severity,
      proofs: [...(known.proofs ?? []), proofOf(other)],
    });
  }
  return index;
}

/** The findings of ONE criterion, each defect once. A proof leaves only when the finding that states
 *  it is in the same list, and never a non-conformity for a recommendation. */
export function foldProofs(findings: Finding[], index: ProofIndex): Finding[] {
  if (!index.statedBy.size) return findings;
  const here = new Map(findings.map((f) => [findingId(f), f]));
  const statedHere = (f: Finding): Finding | undefined => {
    const lead = here.get(index.statedBy.get(findingId(f)) ?? "");
    return lead && (!lead.advisory || f.advisory) ? lead : undefined;
  };
  const carried = new Set(findings.flatMap((f) => (statedHere(f) ? [index.statedBy.get(findingId(f))!] : [])));
  return findings.flatMap((f) => {
    if (statedHere(f)) return [];
    const proven = carried.has(findingId(f)) ? index.proven.get(findingId(f)) : undefined;
    // The copy at hand may carry what the pack changed (an override, a secondary mapping).
    return [proven ? { ...f, severity: RANK[proven.severity] < RANK[f.severity] ? proven.severity : f.severity, proofs: proven.proofs! } : f];
  });
}

/** What the engine already proved of a defect somebody else ruled on, kept beside the ruling. */
export const proofsUnder = (f: Finding): DefectProof[] => [proofOf(f), ...(f.proofs ?? [])];

const INSTRUMENT = {
  fr: { axe: "axe-core", dyn: "sonde navigateur", engine: "moteur", also: "Aussi relevé par" },
  en: { axe: "axe-core", dyn: "browser probe", engine: "engine", also: "Also found by" },
} as const;

/** « Also found by: axe-core, `link-name` (`#logo`) », or nothing for a defect with one proof. */
export function proofsText(f: Pick<Finding, "proofs">, lang: Lang): string | undefined {
  if (!f.proofs?.length) return undefined;
  const t = INSTRUMENT[lang];
  const named = f.proofs.map((p) => {
    const [who, rule] = p.ruleId.startsWith("axe:")
      ? [t.axe, p.ruleId.slice(4)]
      : p.ruleId.startsWith("dyn-")
        ? [t.dyn, p.ruleId.slice(4)]
        : [t.engine, p.ruleId];
    return `${who}, \`${rule}\`${p.selector ? ` (\`${p.selector}\`)` : ""}`;
  });
  return `${t.also}${lang === "fr" ? " :" : ":"} ${named.join(" ; ")}`;
}
