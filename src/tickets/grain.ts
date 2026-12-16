// THE GRAIN — one PURE function from an audit to a list of tickets.
//
// No fs, no network, no console, no process.exit, no Date.now. Everything it needs is on the
// AuditResult. That is what makes the ticket engine testable without a tracker, and what
// makes "decoupled" mean something: the providers below it never see a Finding, and this
// file never sees an HTTP request.
//
// It takes an AuditResult and NOT a PrdUnit[] on purpose: the page and file grains need
// `scope.pages`, `packFindings` and `pageView`, all of which `prdUnits()` has already
// discarded by the time it returns.
import type { AuditResult, Finding, Lang, PageResult, Severity } from "../types.js";
import { findingId } from "../baseline.js";
import { mdUnlinked } from "../md.js";
import { resolveMessage } from "../messages.js";
import { repoRelative } from "../util.js";
import { type PrdUnit, narrowUnits, prdUnits } from "../prd.js";
import { renderAuditorBacklog } from "../auditor.js";
import { causeCorrections, causePlan, causeText, causeIndex, rootCauses } from "../causes.js";
import { attributePages, derivePages, pageBasisWarning, pageResolver, pageView, pagesOf, unattributedFindings, unattributedNote } from "../pages.js";
import { type GrainOptions, type Ticket, type TicketOccurrence, type TicketPlan, UNATTRIBUTED_ID } from "./types.js";
import {
  clampBody,
  componentTitle,
  criterionTitle,
  fileTitle,
  filePreamble,
  independentTitle,
  labelsFor,
  pageCriterionTitle,
  pagePreamble,
  pageTitle,
  renderCause,
  renderCriterionBody,
  singleTitle,
  standardTag,
  unattributedTitle,
} from "./render.js";

const SEV_RANK: Record<Severity, number> = { bloquant: 0, majeur: 1, mineur: 2 };

/** The most severe severity in a set — the ticket's own. Empty ⇒ `mineur`, the least
 *  alarming default, so an empty group can never masquerade as blocking. */
function worstOf(items: { severity: Severity }[]): Severity {
  return items.reduce<Severity>((worst, x) => (SEV_RANK[x.severity] < SEV_RANK[worst] ? x.severity : worst), "mineur");
}

/** The occurrences a ticket carries, so a consumer never has to parse them back out of the
 *  rendered body. Advisory findings ride along: they are part of the unit, just never NC. */
function occurrencesOf(units: PrdUnit[], lang: Lang): TicketOccurrence[] {
  return units.flatMap((u) =>
    u.findings.map((f) => ({
      file: f.file,
      line: f.line,
      selector: f.selectorHint,
      message: resolveMessage(f, lang),
      ...(f.correction ? { correction: f.correction } : {}),
      ...(f.proofs ? { proofs: f.proofs } : {}),
    })),
  );
}

/** The file a finding belongs to, REPO-RELATIVE. A finding raised on a RENDERED capture is
 *  credited to the source component that produced it, not to the capture file nobody edits.
 *  The path is relativised because it lands in the ticket TITLE, which is the de-dupe key: an
 *  absolute path would make that key machine-specific and re-file everything from CI. */
function sourceOf(f: Finding, baseDir: string): string {
  return repoRelative(f.origin?.sourceFile ?? f.file, baseDir);
}

export function buildTickets(result: AuditResult, opts: GrainOptions): TicketPlan {
  const { grain, standard, lang } = opts;
  const { label, tag } = standardTag(standard);
  const limit = opts.bodyLimit ?? Number.POSITIVE_INFINITY;
  const bodyOpts = opts.technical !== undefined ? { technical: opts.technical } : {};
  const backlogOpts = bodyOpts;
  const baseDir = opts.baseDir ?? "";
  const clamp = (body: string): string => clampBody(mdUnlinked(body), limit, lang);

  const ticketFromUnit = (unit: PrdUnit, title: string, scope: Ticket["scope"]): Ticket => ({
    title,
    body: clamp(renderCriterionBody(unit, standard, lang, bodyOpts)),
    labels: labelsFor(unit.severity, unit.advisory === true, tag),
    severity: unit.severity,
    advisory: unit.advisory === true,
    scope,
    occurrences: occurrencesOf([unit], lang),
  });

  /** What no page (or no file) can claim: the occurrences found on none, and the non-conformities of
   *  global scope, which have no occurrence to be found by. */
  const unattributedTicket = (units: PrdUnit[]): Ticket => {
    const advisory = units.every((u) => u.advisory === true);
    // The number in the note must describe the list under it, each finding once.
    const announced = new Set(units.flatMap((u) => u.findings.map(findingId))).size;
    return {
      title: unattributedTitle(label),
      body: clamp(
        [...(announced ? [`> ${unattributedNote(announced, lang)}`, ""] : []), renderAuditorBacklog(result, lang, standard, { ...backlogOpts, units })].join(
          "\n",
        ),
      ),
      labels: labelsFor(worstOf(units), advisory, tag),
      severity: worstOf(units),
      advisory,
      scope: { grain: "page", pageId: UNATTRIBUTED_ID, pageName: UNATTRIBUTED_ID, url: "", basis: "none" },
      occurrences: occurrencesOf(units, lang),
    };
  };

  if (grain === "criterion") {
    const tickets = prdUnits(result, standard, lang).map((u) => ticketFromUnit(u, criterionTitle(u, label), { grain: "criterion", criteriaId: u.criteriaId }));
    return { tickets, unattributed: 0 };
  }

  if (grain === "component") {
    const all = prdUnits(result, standard, lang);
    const { causes } = rootCauses(result, standard, { baseDir });
    const holderOf = causeIndex(causes);
    const held = new Map<string, PrdUnit[]>(causes.map((c) => [c.id, []]));
    const independent: PrdUnit[] = [];
    for (const u of all) {
      if (u.global) {
        independent.push(u);
        continue;
      }
      const by = new Map<string | undefined, Finding[]>();
      for (const f of u.findings) {
        const holder = holderOf(f, u.criteriaId)?.id;
        const list = by.get(holder);
        if (list) list.push(f);
        else by.set(holder, [f]);
      }
      for (const [holder, findings] of by) (holder === undefined ? independent : held.get(holder)!).push(...narrowUnits([{ ...u, findings }], () => true));
    }
    const tickets = causes.flatMap((cause): Ticket[] => {
      const units = held.get(cause.id)!;
      if (!units.length) return [];
      return [
        {
          title: componentTitle(cause, label),
          body: clamp([...renderCause(cause, standard, lang), renderAuditorBacklog(result, lang, standard, { ...backlogOpts, units })].join("\n")),
          labels: labelsFor(cause.severity, false, tag),
          severity: cause.severity,
          advisory: false,
          scope: {
            grain: "component",
            group: cause.id,
            kind: cause.kind,
            basis: cause.basis,
            confidence: cause.confidence,
            criteria: cause.criteria,
            pages: cause.pages.map((p) => p.id),
            states: cause.states.map((p) => p.id),
            cause: causeText(cause, lang),
            plan: causePlan(cause, standard, lang),
            corrections: causeCorrections(cause, lang),
          },
          occurrences: occurrencesOf(units, lang),
        },
      ];
    });
    // What no component holds keeps its ticket per criterion, under a title of its own: the same
    // criterion filed under the `criterion` grain counts other occurrences.
    for (const u of independent) tickets.push(ticketFromUnit(u, independentTitle(u, label), { grain: "criterion", criteriaId: u.criteriaId }));
    return { tickets, unattributed: 0 };
  }

  if (grain === "single") {
    const units = prdUnits(result, standard, lang);
    if (!units.length) return { tickets: [], unattributed: 0 };
    return {
      tickets: [
        {
          title: singleTitle(label),
          // renderAuditorBacklog — not a second template. It also fixes a real inconsistency
          // in the pre-v3 consolidated body, which sectioned advisory units AMONG the
          // severity groups instead of isolating them in their own trailing section.
          // The components and their plans come first, in the same body.
          body: clamp(
            [
              ...rootCauses(result, standard, { baseDir }).causes.flatMap((cause) => renderCause(cause, standard, lang, "##")),
              renderAuditorBacklog(result, lang, standard, backlogOpts),
            ].join("\n"),
          ),
          labels: labelsFor(
            worstOf(units),
            units.every((u) => u.advisory === true),
            tag,
          ),
          severity: worstOf(units),
          advisory: units.every((u) => u.advisory === true),
          scope: { grain: "single" },
          occurrences: occurrencesOf(units, lang),
        },
      ],
      unattributed: 0,
    };
  }

  if (grain === "file") {
    // The RUN's units, narrowed to each file. Deriving them from a narrowed audit does not narrow
    // them: a pack reads `criteria[].findings`, so every file's ticket carried every file's defects.
    const all = prdUnits(result, standard, lang);
    const files = [...new Set(all.flatMap((u) => u.findings.map((f) => sourceOf(f, baseDir))))].sort();
    const tickets: Ticket[] = [];
    for (const file of files) {
      const units = narrowUnits(all, (f) => sourceOf(f, baseDir) === file);
      const advisory = units.every((u) => u.advisory === true);
      tickets.push({
        title: fileTitle(file, label),
        body: clamp([...filePreamble(file, lang), renderAuditorBacklog(result, lang, standard, { ...backlogOpts, units })].join("\n")),
        labels: labelsFor(worstOf(units), advisory, tag),
        severity: worstOf(units),
        advisory,
        scope: { grain: "file", file },
        occurrences: occurrencesOf(units, lang),
      });
    }
    const global = all.filter((u) => u.global);
    if (global.length) tickets.push(unattributedTicket(global));
    return { tickets, unattributed: 0 };
  }

  // ---- the page grains -------------------------------------------------------------------
  // Same ordering cmdPages uses: pagesOf → guard → attributePages (which MUTATES `result` by
  // stamping `f.page`) → derivePages. Nothing here re-decides a status.
  const scope = pagesOf(result);
  if (!scope.length) return { tickets: [], unattributed: 0, error: "no-pages" };
  attributePages(result, scope);
  const derived = derivePages(result, scope);
  const orphans = unattributedFindings(result);
  const tickets: Ticket[] = [];
  const all = prdUnits(result, standard, lang);
  // One defect of the whole site is one ticket, the unattributed one below: every page fails for it,
  // and none of them is where it is fixed.
  const siteWide = new Set(all.filter((u) => u.global).map((u) => u.criteriaId));

  for (const page of derived) {
    const view = pageView(result, page);
    const units = prdUnits(view, standard, lang, page.id).filter((u) => !(u.global && siteWide.has(u.criteriaId)));
    if (!units.length) continue;
    const warning = pageBasisWarning(page.basis, lang);
    const preamble = pagePreamble(page, lang, warning);

    if (grain === "page") {
      const advisory = units.every((u) => u.advisory === true);
      tickets.push({
        title: pageTitle(page.id, label),
        body: clamp([...preamble, renderAuditorBacklog(view, lang, standard, { ...backlogOpts, units })].join("\n")),
        labels: labelsFor(worstOf(units), advisory, tag),
        severity: worstOf(units),
        advisory,
        scope: pageScopeOf(page),
        occurrences: occurrencesOf(units, lang),
      });
      continue;
    }

    for (const u of units) {
      const t = ticketFromUnit(u, pageCriterionTitle(page.id, u, label), {
        grain: "page-criterion",
        pageId: page.id,
        pageName: page.name,
        url: page.url,
        ...(page.auth !== undefined ? { auth: page.auth } : {}),
        basis: page.basis,
        criteriaId: u.criteriaId,
      });
      tickets.push({ ...t, body: clamp([...preamble, t.body].join("\n")) });
    }
  }

  // Honesty rule 1: findings no page could claim get their OWN ticket. Dropping them would
  // hide non-conformities; spreading them across pages would invent them. Both grains emit
  // it, so the orphan backlog is never a casualty of the chosen granularity.
  const resolver = pageResolver(result);
  const unclaimed = [...narrowUnits(all, (f) => !resolver.pageOf(f)), ...all.filter((u) => u.global)];
  if (unclaimed.length) tickets.push(unattributedTicket(unclaimed));

  return { tickets, unattributed: orphans.length };
}

function pageScopeOf(page: PageResult): Ticket["scope"] {
  return {
    grain: "page",
    pageId: page.id,
    pageName: page.name,
    url: page.url,
    ...(page.auth !== undefined ? { auth: page.auth } : {}),
    basis: page.basis,
  };
}
