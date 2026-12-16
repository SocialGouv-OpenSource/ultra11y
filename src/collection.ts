// THE COLLECTION DIAGNOSTIC — was the evidence the declared scope calls for really collected? (#275)
//
// A snapshot directory, a non-empty file or a citation that resolves says nothing about what was
// captured: the DOM may be cut short, the screenshot may be another page's, the probes may have
// run out of time, the dialog the journey was meant to open may never have opened. This module
// reads what a run left on disk, with no model and no browser, and says for every page, state and
// viewport what is there, what is not, and why.
//
// It qualifies EVIDENCE and decides no criterion. `complete` never means a test passed, a gap
// never removes a non-conformity, and neither ever makes a criterion not applicable.
//
//   buildCollection    the diagnostic, stored as `scope.collection` in the audit;
//   recheckCollection  the same diagnostic held against the disk again, at fold and check time;
//   collectionFor      « is the collection sufficient for this test, on this page, in this state,
//                      at this viewport? ».
//
// Completeness is relative to what the repository DECLARES (its sample, its journeys) and to what
// a test needs. It never claims that every possible state was explored.
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { PROBE_KEYS, graphicsOf, isNamed, selectorFor, subjectsForPackCriterion, subjectsForSc } from "./adjudicate-subjects.js";
import { STRESS_RULES } from "./axe-map.js";
import { parseCaptureProvenance } from "./capture.js";
import { loadConfig } from "./config.js";
import { isOperated, reactiveFields } from "./context-change.js";
import { journeyScopeFor, listJourneyFiles } from "./journey.js";
import { isShownIn } from "./exposure.js";
import { type Doc, type El, attr, parseHtml, textContent } from "./parse/html.js";
import { differByFragment, pageAt, sessionsAgree } from "./page-ids.js";
import { type PageFace, pageAddress, sameFace } from "./same-page.js";
import { matchSample, pagesOf } from "./pages.js";
import { renderedRulesFor } from "./rules/rendered.js";
import { type Graphic, triedOn, unexplored } from "./graphics.js";
import { errorEvents, formsOf, formsToFail } from "./form-errors.js";
import { KIND_TEST, exposes, messageTests } from "./status-messages.js";
import {
  MANIFEST_FILE,
  MANIFEST_VERSION,
  PAGES_DIR,
  PROBES_VERSION,
  SNAPSHOT_FILES,
  type SnapshotManifest,
  type SnapshotMeta,
  type SnapshotProbes,
  WALK_DEPENDENT_SCS,
  align,
  asScriptsDigest,
  attachSignals,
  evidenceId,
  holdsSnapshot,
  asMedia,
  asSr,
  type Generation,
  readGeneration,
  sha256,
  validateSnapshotMeta,
} from "./snapshot.js";
import { type StandardId, allCriteria, getCriterion, isCore, loadPack } from "./standards/index.js";
import type {
  AuditResult,
  CollectionDiagnostic,
  CollectionEntry,
  CollectionReason,
  CollectionReasonCode,
  CollectionStatus,
  ContextObservation,
  JourneyRecord,
  Lang,
} from "./types.js";
import { allSC, getSC } from "./wcag.js";

export const INITIAL_STATE = "initial";
export const journeyState = (journey: string, step: number): string => `${journey}#${step}`;

const PROBED_SCS = Object.keys(PROBE_KEYS).filter((sc) => sc !== "4.1.3");

/** What a capture of any page is expected to hold. 4.1.3 is left out: its probe types into the
 *  page and is opt-in, so only the tests that need it ask for it. */
const EXPECTED = [
  "dom.html",
  "doctype",
  "styles.json",
  "boxes.json",
  "css.json",
  "screen.png",
  "axe.json",
  ...PROBED_SCS.map((sc) => `probe:${sc}`),
  "scripts.json",
  "axtree.json",
  "sr.json",
  "media.json",
];
/** The flash measure is `scan`'s, on the page as loaded: a journey state never carries it. */
const FLASH = "media:flash";

/** The file an evidence name is read from: a fault of the file is a fault of all it holds. */
export const fileOf = (artefact: string): string =>
  /^(?:probe|message|error):/.test(artefact) ? "probes.json" : artefact === FLASH ? "media.json" : artefact === "doctype" ? "meta.json" : artefact;

const CUT_SHORT = /within \d+ ?ms|time[ds]?[ -]?out|\bbudget of\b/i;
/** A control of this very state was acted on: where that led is on record here, on this state. */
export const ACTED = "probe:contexts";
/** A status message was seen there: `message:7.5.1`, by the test its words point to. A text they point
 *  to none for proves no test, and neither does a live region alone (#257). */
const MESSAGE = "message:";
/** What has to have HAPPENED in a cited capture before a test about it can be passed: a message seen
 *  (7.5), an entry refused (11.10 after the validation, 11.11; src/form-errors.ts, #262). */
const EVENTS: Record<string, Record<string, string>> = {
  wcag: { "4.1.3": MESSAGE, "3.3.1": "error:", "3.3.3": "error:help" },
  rgaa: {
    ...Object.fromEntries(Object.values(KIND_TEST).map((t) => [t, MESSAGE + t])),
    "11.10.3": "error:empty",
    "11.10.4": "error:empty",
    "11.10.6": "error:format",
    "11.10.7": "error:format",
    "11.11.1": "error:help",
    "11.11.2": "error:help",
  },
};
export const eventOf = (standard: StandardId, test: string): string | undefined => EVENTS[isCore(standard) ? "wcag" : standard]?.[test];
const INTERACTIONS = new Set(["click", "fill", "press", "select", "check"]);

// ---- one snapshot directory, read -----------------------------------------------------------

type Inspected = Omit<CollectionEntry, "status" | "state" | "expected"> & {
  auth?: boolean;
  journey?: SnapshotMeta["journey"];
  /** The fields a script may listen to. */
  fields?: El[];
  /** The forms that can refuse an entry. */
  forms?: El[];
  /** The drawings that can be operated. */
  graphics?: { doc: Doc; g: Graphic }[];
  /** Everything a journey did on this state, or that led to it. */
  contexts?: ContextObservation[];
};

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Nothing a reader could perceive: no text, no image, no control. */
function rendersNothing(dom: string): boolean {
  const body = dom.replace(/<!--[\s\S]*?-->/g, "").replace(/<(head|script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  return !/<(img|svg|video|audio|canvas|iframe|object|embed|input|button|select|textarea)\b/i.test(body) && !body.replace(/<[^>]*>/g, "").trim();
}

function manifestIn(held: Generation | undefined): SnapshotManifest | "corrupt" | undefined {
  const text = held?.text(MANIFEST_FILE);
  if (text === undefined) return undefined;
  try {
    const m = JSON.parse(text) as SnapshotManifest;
    if (m.v > MANIFEST_VERSION || typeof m.artefacts !== "object" || m.artefacts === null || evidenceId(m) !== m.evidence) return "corrupt";
    return m;
  } catch {
    return "corrupt";
  }
}

/** Read one snapshot directory, `owners` naming the collection each known file hash belongs to. */
function inspect(root: string, id: string, owners: Map<string, string>): Inspected {
  const dir = join(root, PAGES_DIR, id);
  const out: Inspected = { page: id, present: [], reasons: [] };
  const why = (code: CollectionReasonCode, artefact?: string, detail?: string): void => {
    out.reasons.push({ code, ...(artefact ? { artefact } : {}), ...(detail ? { detail: detail.replace(/[`\s]+/g, " ").slice(0, 300) } : {}) });
  };
  if (!existsSync(dir)) {
    why("absent");
    return out;
  }
  const held = readGeneration(dir, [MANIFEST_FILE, ...SNAPSHOT_FILES]);
  if (!held) {
    why("absent", undefined, "collected again each time it was read");
    return out;
  }
  const files = new Map(SNAPSHOT_FILES.flatMap((f) => (held.bytes(f) ? [[f as string, held.bytes(f)!] as const] : [])));

  // WHAT THIS COLLECTION WROTE, held against what is there now.
  const manifest = manifestIn(held);
  if (manifest === undefined) why("no-manifest");
  else if (manifest === "corrupt") why("corrupt", undefined, MANIFEST_FILE);
  else {
    out.evidence = manifest.evidence;
    if (manifest.page !== id) why("mismatch", undefined, `${MANIFEST_FILE}: ${manifest.page}`);
    for (const [f, a] of Object.entries(manifest.artefacts)) {
      const bytes = files.get(f);
      if (!bytes) why("absent", f);
      else if (sha256(bytes) !== a.sha256) {
        const owner = owners.get(sha256(bytes));
        why("mismatch", f, owner && owner !== id ? `collected for ${owner}` : "edited or replaced since the collection");
      }
    }
    for (const f of files.keys()) if (!manifest.artefacts[f]) why("stale", f, "not written by this collection");
  }
  const faulty = (f: string): boolean => out.reasons.some((r) => r.artefact === f);

  const json = (f: string): unknown => {
    const bytes = files.get(f);
    if (!bytes) return undefined;
    try {
      return JSON.parse(bytes.toString("utf8"));
    } catch {
      return null;
    }
  };
  /** Credit a file that is there, reads, and is this collection's own. */
  const credit = (f: string, readable: boolean, also: string[] = [f]): boolean => {
    if (!files.has(f)) return false;
    if (!readable) why("corrupt", f);
    if (faulty(f)) return false;
    out.present.push(...also);
    return true;
  };

  // IDENTITY.
  const meta = validateSnapshotMeta(json("meta.json") ?? null);
  if (!meta.ok || !meta.meta) why("corrupt", undefined, "meta.json");
  else {
    const m = meta.meta;
    if (m.id !== id) why("mismatch", undefined, `meta.json: ${m.id}`);
    if (faulty("meta.json")) why("mismatch", undefined, "meta.json");
    Object.assign(out, {
      url: m.url,
      ...(m.auth !== undefined ? { auth: m.auth } : {}),
      ...(m.viewport ? { viewport: m.viewport } : {}),
      ...(m.capturedAt ? { capturedAt: m.capturedAt } : {}),
      ...(m.journey ? { journey: m.journey } : {}),
    });
    if (m.doctype !== undefined) out.present.push("doctype");
    if (m.loading?.length) why("loading", undefined, m.loading.join(", "));
    const placeholders = m.consentMarkers?.filter((c) => c.startsWith("placeholder"));
    if (placeholders?.length) why("consent", "media.json", placeholders.join(", "));
  }

  // THE DOM, and the digests joined to it.
  const dom = files.get("dom.html")?.toString("utf8");
  if (dom === undefined) {
    if (!faulty("dom.html")) why("absent", "dom.html");
  } else {
    const prov = parseCaptureProvenance(dom);
    if (prov?.page && prov.page !== id) why("mismatch", "dom.html", `collected for ${prov.page}`);
    else if (!dom.trim() || rendersNothing(dom)) why("empty", "dom.html");
    else if (!/<\/html>\s*$/i.test(dom)) why("truncated", "dom.html");
    credit("dom.html", true);
  }
  const doc = dom === undefined ? undefined : parseHtml(dom, "snapshot");
  for (const f of ["styles.json", "boxes.json"]) {
    const d = json(f) as { entries?: { i: number; tag: string }[]; truncated?: boolean } | null | undefined;
    const readable = Array.isArray(d?.entries);
    if (readable && doc && !align(doc, d!.entries!)) why("mismatch", f, "measured on another DOM");
    else if (d?.truncated) why("truncated", f);
    credit(f, readable);
  }
  // `truncated` on css.json is no gap: the collector keeps every rule a criterion reads whatever
  // its cap (src/collector.ts). A sheet the browser refused to open is one.
  const css = json("css.json") as { rules?: unknown; unreadable?: number } | null | undefined;
  if (css?.unreadable) why("truncated", "css.json", `${css.unreadable} unreadable stylesheet(s)`);
  credit("css.json", Array.isArray(css?.rules));

  // WHAT WAS MEASURED.
  const axe = json("axe.json") as { ran?: boolean; violations?: unknown } | null | undefined;
  if (axe && axe.ran !== true) why("probe-skipped", "axe.json");
  credit("axe.json", Array.isArray(axe?.violations));
  const probes = json("probes.json") as SnapshotProbes | null | undefined;
  if (credit("probes.json", !!probes && typeof probes === "object", [])) {
    const old = (probes!.v ?? 1) < PROBES_VERSION;
    for (const [sc, keys] of Object.entries(PROBE_KEYS)) {
      const hits = keys.some((k) => ((probes as Record<string, unknown>)[k] as unknown[] | undefined)?.length);
      const probed = Array.isArray(probes!.probed) && probes!.probed.includes(sc);
      if (probed && old && WALK_DEPENDENT_SCS.includes(sc)) why("legacy-format", `probe:${sc}`);
      else if (probed || hits) out.present.push(`probe:${sc}`);
    }
    if (probes!.reflow?.width && probes!.reflow.width > 320) why("mismatch", "probe:1.4.10", `measured at ${probes!.reflow.width}px, not 320px`);
    // Taking the focus of a field is not exercising it.
    const contexts = Array.isArray(probes!.contexts) ? probes!.contexts : [];
    const acted = contexts.filter(isOperated);
    if (acted.length) out.present.push(ACTED);
    out.contexts = contexts;
    out.present.push(
      ...new Set(
        contexts
          .flatMap((o) => (o.messages ?? []).filter((m) => isOperated(o) || m.left))
          .filter((m) => !m.focused)
          .flatMap((m) => messageTests(m).map((t) => MESSAGE + t)),
      ),
    );
    // Leaving a field operates nothing, and a form may refuse that field then.
    const seen = formsOf(contexts);
    out.present.push(...new Set(seen.flatMap(errorEvents)));
    const far = contexts.flatMap((o) =>
      (o.messages ?? []).flatMap((m) =>
        m.left ? [{ left: m.left, text: m.text, ...(["role", "equivalent"].includes(exposes(m, "error")) ? { exposed: true as const } : {}) }] : [],
      ),
    );
    if (far.length) out.farErrors = far;
    for (const s of Array.isArray(probes!.skipped) ? probes!.skipped : []) why(CUT_SHORT.test(s.why) ? "timeout" : "probe-skipped", `probe:${s.sc}`, s.why);
  }
  const scripts = asScriptsDigest(json("scripts.json"));
  if (scripts?.collected === "none") why("probe-skipped", "scripts.json", scripts.why);
  if (scripts?.truncated || scripts?.invalid) why("truncated", "scripts.json", Object.keys({ ...scripts.truncated, ...scripts.invalid }).join(", "));
  credit("scripts.json", !!scripts);
  if (doc) {
    // What a live region came to say while the page was captured says which kind of message that was, by
    // the same words as one an action brought. Never what the recorded DOM holds: that was read before.
    for (const r of scripts?.liveRegions ?? [])
      if (doc.elements[r.i]?.tag === r.tag) out.present.push(...(r.said ?? []).flatMap((m) => messageTests(m).map((t) => MESSAGE + t)));
    out.present = [...new Set(out.present)];
    out.fields = reactiveFields(doc.elements, faulty("scripts.json") ? undefined : scripts);
    out.forms = formsToFail(doc.elements);
    // What a drawing answers is in the digest, read beside the document it describes.
    if (scripts && !faulty("scripts.json")) doc.signals = { ...doc.signals, scripts };
    out.graphics = graphicsOf(doc)
      .filter((g) => g.use === "interactive")
      .map((g) => ({ doc, g }));
  }
  credit("axtree.json", !!json("axtree.json"));
  const sr = asSr(json("sr.json"));
  if (sr?.truncated) why("truncated", "sr.json");
  credit("sr.json", !!sr);
  const media = asMedia(json("media.json"));
  if (credit("media.json", !!media) && !out.journey) {
    if (media!.flash && media!.flash.outcome !== "undersampled") out.present.push(FLASH);
    else if (media!.flash || media!.flashSkipped)
      why(CUT_SHORT.test(media!.flashSkipped ?? "") ? "timeout" : "probe-skipped", FLASH, media!.flashSkipped ?? "undersampled");
  }

  // THE SCREENSHOTS: the signature says PNG, the closing chunk says whole.
  for (const f of ["screen.png", "screen-full.png", "screen-320.png", "screen-spacing.png", "screen-zoom.png"]) {
    const png = files.get(f);
    const readable = !!png?.subarray(0, 8).equals(PNG_HEAD);
    if (readable && png!.subarray(-8, -4).toString("latin1") !== "IEND") why("truncated", f);
    credit(f, readable);
  }
  return out;
}

const same = (a: CollectionReason, b: CollectionReason): boolean => a.code === b.code && a.artefact === b.artefact;

/** The entry's status, from its reasons and its gaps; a gap nothing explains is named. */
function settle(e: Omit<CollectionEntry, "status">): CollectionEntry {
  const present = [...new Set(e.present)].sort();
  const reasons = [...e.reasons];
  if (existing(reasons)) {
    const silent = e.expected.filter((x) => !present.includes(x) && !reasons.some((r) => r.artefact === x || r.artefact === fileOf(x)));
    // A file nothing was read from is one gap; one that holds something else is a gap per piece.
    const nameOf = (x: string): string => (present.some((p) => fileOf(p) === fileOf(x)) || x === "doctype" ? x : fileOf(x));
    for (const artefact of new Set(silent.map(nameOf))) reasons.push({ code: "not-collected", artefact });
  }
  const whole = reasons.filter((r) => !r.artefact).map((r) => r.code);
  const status: CollectionStatus = whole.some((c) => c === "absent" || c === "not-reached" || c === "timeout" || c === "not-collected")
    ? "missing"
    : whole.some((c) => c === "corrupt" || c === "mismatch") || reasons.some((r) => r.artefact === "dom.html" && r.code !== "truncated" && r.code !== "empty")
      ? "error"
      : reasons.length
        ? "partial"
        : "complete";
  const { page, state, parent, interacted, untried, untriedForms, untriedGraphics, farErrors, url, viewport, capturedAt, evidence, expected } = e;
  return {
    page,
    state,
    ...(parent ? { parent } : {}),
    ...(interacted ? { interacted } : {}),
    ...(untried ? { untried } : {}),
    ...(untriedForms ? { untriedForms } : {}),
    ...(untriedGraphics ? { untriedGraphics } : {}),
    ...(farErrors ? { farErrors } : {}),
    ...(url ? { url } : {}),
    ...(viewport ? { viewport } : {}),
    ...(capturedAt ? { capturedAt } : {}),
    ...(evidence ? { evidence } : {}),
    status,
    expected,
    present,
    reasons,
  };
}

/** Is there a capture to find gaps in? One that was never taken has a single reason, not twenty. */
const existing = (reasons: CollectionReason[]): boolean =>
  !reasons.some((r) => !r.artefact && (r.code === "absent" || r.code === "not-reached" || r.code === "timeout" || r.code === "not-collected"));

const overall = (entries: CollectionEntry[]): CollectionStatus => {
  const has = (s: CollectionStatus): boolean => entries.some((e) => e.status === s);
  if (entries.every((e) => e.status === "complete")) return "complete";
  if (entries.every((e) => e.status === "missing")) return "missing";
  return has("error") ? "error" : "partial";
};

function snapshotIds(root: string): string[] {
  try {
    return readdirSync(join(root, PAGES_DIR), { withFileTypes: true })
      .filter((d) => d.isDirectory() && holdsSnapshot(join(root, PAGES_DIR, d.name)))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/** How far one snapshot can be relied on, to choose between two captures of one state
 *  (src/duplicates.ts). `rank`: sound first, then its status. `held`: how much of what a capture is
 *  expected to hold it holds. `sound`: its DOM is the page, whole, loaded and as collected. */
export function captureStanding(root: string, id: string): { sound: boolean; rank: number; held: number } {
  const found = inspect(root, id, new Map());
  const e = settle({ ...found, state: INITIAL_STATE, expected: [...EXPECTED, FLASH] });
  const sound = e.present.includes("dom.html") && !e.reasons.some((r) => (r.artefact ? r.artefact === "dom.html" : r.code !== "no-manifest"));
  return {
    sound,
    rank: { missing: 0, error: 1, partial: 2, complete: 3 }[e.status] + (sound ? 10 : 0),
    held: e.expected.filter((x) => e.present.includes(x)).length,
  };
}

/** Which collection each file on record belongs to, so a misplaced one can be given back. */
function ownersOf(root: string, ids: string[]): Map<string, string> {
  const owners = new Map<string, string>();
  for (const id of ids) {
    const m = manifestIn(readGeneration(join(root, PAGES_DIR, id), [MANIFEST_FILE]));
    if (m && m !== "corrupt") for (const a of Object.values(m.artefacts)) if (!owners.has(a.sha256)) owners.set(a.sha256, m.page);
  }
  return owners;
}

/** Where a page is on its site: a journey may start from a path alone. */
const pathOf = (url: string): string | undefined => {
  try {
    const u = new URL(url, "http://x.invalid");
    return `${u.pathname.replace(/\/+$/, "") || "/"}${u.hash}`;
  } catch {
    return undefined;
  }
};

const resolved = (href: string | undefined, from: string | undefined): string | undefined => {
  try {
    return href && from ? pageAddress(new URL(href, from).href) : undefined;
  } catch {
    return undefined;
  }
};

/** The diagnostic for a run: every snapshot on disk, then every declared sample page and journey
 *  step that has none. Undefined when nothing declares a page, so a source-only audit is
 *  unchanged. `audit` says which snapshots were read and what the last scan refused. */
export function buildCollection(audit: AuditResult, root: string): CollectionDiagnostic | undefined {
  // Another capture of a page that was read is named as a duplicate, not as a gap (#286).
  const aside = new Set((audit.scope.duplicates?.setAside ?? []).map((d) => resolve(d.file)));
  const onDisk = snapshotIds(root);
  const duplicate = onDisk.filter((id) => aside.has(resolve(root, PAGES_DIR, id, "dom.html")));
  const ids = onDisk.filter((id) => !duplicate.includes(id));
  const owners = ownersOf(root, ids);
  const journeys = (audit.scope.journeys ?? journeyScopeFor(root))?.journeys ?? [];
  const stepAt = (j: JourneyRecord | undefined, n: number) => j?.steps.find((s) => s.n === n);
  const read = audit.scope.pagesAudited;
  const refused = new Map((audit.scope.redirected ?? []).map((r) => [r.id, r]));
  const refusal = (id: string): string | undefined => {
    const r = refused.get(id);
    return r && (r.detail ?? (r.status ? `HTTP ${r.status}` : `redirected to ${r.landed}`));
  };

  const entries: Omit<CollectionEntry, "status">[] = [];
  const forms = new Map<string, Required<Pick<Inspected, "fields" | "forms" | "graphics" | "contexts">> & { at?: { name: string; step: number } }>();
  const sessions = new Map<string, boolean>();
  for (const id of ids) {
    const { journey, auth, fields = [], forms: own = [], graphics = [], contexts = [], ...found } = inspect(root, id, owners);
    if (auth !== undefined) sessions.set(id, auth);
    const declared = journeys.flatMap((j) => j.steps.filter((s) => s.page === id).map((s) => ({ j, s })))[0];
    const at = journey ?? (declared ? { name: declared.j.name, step: declared.s.n } : undefined);
    if (declared && (journey?.name !== declared.j.name || journey.step !== declared.s.n))
      found.reasons.push({ code: "mismatch", detail: "meta.json: journey" });
    forms.set(id, { fields, forms: own, graphics, contexts, ...(at ? { at } : {}) });
    const replayed = journey ? journeys.find((j) => j.name === journey.name) : undefined;
    // A state the last replay did not reach: what is on disk is an earlier replay's.
    if (replayed && replayed.status !== "not-run" && !declared) found.reasons.push({ code: "stale", detail: "not recorded by the last replay of the journey" });
    const why = refusal(id);
    if (why && !journey) found.reasons.push({ code: "stale", detail: `the last scan did not reach this page: ${why}` });
    if (read && !read.includes(id)) found.reasons.push({ code: "not-read" });
    entries.push({ ...found, state: at ? journeyState(at.name, at.step) : INITIAL_STATE, expected: at ? EXPECTED : [...EXPECTED, FLASH] });
  }

  // DECLARED PAGES WITH NO CAPTURE.
  // What the scan was given and what is declared now are two lists: an entry renamed since is one page.
  const samples: { id: string; url: string; auth?: boolean }[][] = [audit.scope.sample?.pages ?? []];
  try {
    samples.push(loadConfig(root)?.sample?.pages ?? []);
  } catch {
    /* an unreadable config is `sample check`'s to report */
  }
  const known = new Set([...duplicate, ...entries.map((e) => e.page)]);
  const initials = entries.filter((e) => e.state === INITIAL_STATE).map((e) => ({ id: e.page, url: e.url, auth: sessions.get(e.page) }));
  const uncaptured = samples.flatMap((sample) => {
    const own = sample.filter((p) => !duplicate.includes(p.id));
    const matched = matchSample(own, initials);
    return own.filter((p) => !matched.has(p.id));
  });
  for (const p of uncaptured) {
    if (known.has(p.id)) continue;
    known.add(p.id);
    if (p.auth !== undefined) sessions.set(p.id, p.auth);
    const detail = refusal(p.id);
    const code = !detail ? "not-collected" : CUT_SHORT.test(detail) ? "timeout" : "not-reached";
    const expected = [...EXPECTED, FLASH];
    entries.push({
      page: p.id,
      state: INITIAL_STATE,
      ...(p.url ? { url: p.url } : {}),
      expected,
      present: [],
      reasons: [{ code, ...(detail ? { detail } : {}) }],
    });
  }

  // WHAT EACH STATE IS A STATE OF, and the states a journey was meant to build and did not.
  const initial = entries.flatMap((e) => (e.state === INITIAL_STATE && e.url ? [{ page: e.page, url: e.url, auth: sessions.get(e.page) }] : []));
  const replayable = listJourneyFiles(root).flatMap((f) => f.validation.journey ?? []);
  const starts = new Map(replayable.map((j) => [j.name, j.startUrl] as const));
  const signedIn = new Set(replayable.flatMap((j) => (j.storageState ? [j.name] : [])));
  const states = new Map(entries.filter((e) => e.state !== INITIAL_STATE).map((e) => [e.state, e]));
  for (const e of states.values()) {
    const parent = pageAt(initial, e.url, sessions.get(e.page));
    if (parent) e.parent = parent.page;
    const [name, n] = e.state.split("#");
    const j = journeys.find((x) => x.name === name);
    if (j?.steps.some((s) => s.n <= Number(n) && INTERACTIONS.has(s.action))) e.interacted = true;
  }
  // A capture with its computed styles, which say what it shows. Read only where a graphic asks.
  const docs = new Map<string, Doc>();
  const measured = (page: string): Doc => {
    let doc = docs.get(page);
    if (!doc) {
      const dir = join(root, PAGES_DIR, page);
      // Gone, or collected again meanwhile: a capture without its styles shows nothing.
      doc = parseHtml(readGeneration(dir, ["dom.html"])?.text("dom.html") ?? "", join(dir, "dom.html"));
      attachSignals(doc);
      docs.set(page, doc);
    }
    return doc;
  };
  // WHERE EACH ACTION WAS DONE: the page it was seen on (src/same-page.ts), which is not always the one
  // its capture holds. Two pages may well carry the same component under the same id: what one was asked
  // says nothing of the other.
  const acts = [...forms.values()].flatMap((x) => x.contexts);
  const arrivals = new Map(acts.filter((o) => o.loaded).map((o) => [`${o.journey}#${o.step}`, o]));
  const loading = new Set([...arrivals.keys(), ...journeys.flatMap((j) => j.steps.filter((s) => s.action === "goto").map((s) => `${j.name}#${s.n}`))]);
  /** Which document of the journey was there once a step was done: another one is another page. */
  const documentAt = (name: string, step: number): number => {
    let n = 0;
    for (let s = 0; s <= step; s++) if (loading.has(`${name}#${s}`)) n++;
    return n;
  };
  const faceOf = (x: Pick<CollectionEntry, "page" | "url">): PageFace => {
    const { elements } = measured(x.page);
    const said = (tag: string): string[] => elements.filter((el) => el.tag === tag).map((el) => textContent(el));
    return { url: x.url ?? "", title: said("title")[0] ?? "", headings: said("h1") };
  };
  interface Place {
    url: string;
    journey: string;
    /** See `documentAt`. */
    document: number;
  }
  const placesOf = (o: ContextObservation): Place[] => {
    const came = arrivals.get(`${o.journey}#${o.step}`);
    const document = documentAt(o.journey, o.step);
    const after = !came || o.before.url === came.after.url;
    const here = { url: o.before.url, journey: o.journey, document: after ? document : document - 1 };
    // What a server answers to a form is about the form that was sent as well.
    return came && after && o !== came && o.form && o.selector === came.selector
      ? [here, { url: came.before.url, journey: o.journey, document: document - 1 }]
      : [here];
  };
  const places = new Map(acts.map((o) => [o, placesOf(o)]));
  /** Signed in or not when it was done: the same address in another session is another page. */
  const sessionOf = new Map([...forms].flatMap(([id, x]) => x.contexts.map((o) => [o, sessions.get(id)] as const)));
  /** The route one of two addresses leaves unsaid, where a single one is known under it. */
  const oneRoute = (a: string, b: string): boolean =>
    differByFragment(a, b) &&
    new Set([a, b, ...entries.map((x) => x.url ?? "")].filter((u) => differByFragment(u, a.split("#")[0])).map(pageAddress)).size <= 2;
  /** Is this capture one of that page? Its address says so, or the only page it can be one of; else, in
   *  one same document, what the page calls itself. */
  const isAt = (e: Omit<CollectionEntry, "status">, p: Place): boolean => {
    if (!e.url) return false;
    if (pageAddress(p.url) === pageAddress(e.url) || oneRoute(pageAddress(p.url), pageAddress(e.url))) return true;
    const at = forms.get(e.page)?.at;
    const sameDocument = (x: { name: string; step: number } | undefined): boolean => x?.name === p.journey && documentAt(x.name, x.step) === p.document;
    if (!sameDocument(at)) return false;
    const was = entries.find((x) => x.url === p.url && sameDocument(forms.get(x.page)?.at));
    return !!was && sameFace(faceOf(was), faceOf(e));
  };
  // THE FIELDS NOBODY EXERCISED. One tried on this page counts in all its states, whatever the journey.
  for (const e of entries) {
    const own = forms.get(e.page);
    if (!own) continue;
    const done = [...places].filter(([o, at]) => sessionsAgree(sessionOf.get(o), sessions.get(e.page)) && at.some((p) => isAt(e, p))).map(([o]) => o);
    const operated = done.filter(isOperated);
    const tried = own.fields.filter((f) => operated.some((o) => isNamed(f, o.selector)));
    // One button of a radio group answers for the group.
    const groups = new Set(tried.map((f) => attr(f, "type") === "radio" && attr(f, "name")).filter(Boolean));
    const left = own.fields.filter((f) => !tried.includes(f) && !(attr(f, "type") === "radio" && groups.has(attr(f, "name") ?? "")));
    const addressed = e.url && pageAddress(e.url);
    const isCaptured = (to: string | undefined): boolean =>
      !!to && to !== addressed && entries.some((x) => x.url && pageAddress(x.url) === to && x.present.includes("dom.html"));
    // A state of another page may hold an element of the same id: it shows nothing of this one.
    const states = entries.filter((x) => x === e || (x.parent ?? x.page) === (e.parent ?? e.page) || (!!x.url && pageAddress(x.url) === addressed));
    const gaps = own.graphics.map(({ doc, g }) => ({
      g,
      ...unexplored(g, triedOn(doc, g, operated, isNamed), {
        shown: (target) => states.some((x) => x.present.includes("dom.html") && isShownIn(target, doc, measured(x.page), x === e)),
        captured: (via, followed) => isCaptured(resolved(attr(via, "href"), e.url)) || followed.some((o) => isCaptured(pageAddress(o.opened ?? o.after.url))),
      }),
    }));
    const open = (of: "alternative" | "functions"): string[] => [...new Set(gaps.filter((x) => x[of]).map((x) => selectorFor(x.g.el)))];
    const [alternative, functions] = [open("alternative"), open("functions")];
    if (alternative.length || functions.length)
      e.untriedGraphics = { ...(alternative.length ? { alternative } : {}), ...(functions.length ? { functions } : {}) };
    if (left.length) e.untried = [...new Set(left.map(selectorFor))];
    const failed = formsOf(done).filter((f) => errorEvents(f).length);
    const silent = own.forms.filter((f) => !failed.some((x) => isNamed(f, x.selector)));
    if (silent.length) e.untriedForms = [...new Set(silent.map(selectorFor))];
  }
  for (const j of journeys) {
    const start = starts.get(j.name);
    let parent =
      start === undefined
        ? undefined
        : pageAt(
            initial.map((p) => ({ ...p, url: pathOf(p.url) })),
            pathOf(start),
            signedIn.has(j.name) || undefined,
          )?.page;
    const steps = j.steps.length ? j.steps : [{ n: 0, action: "goto", label: "", status: j.status }];
    for (const s of steps) {
      const state = journeyState(j.name, s.n);
      const here = states.get(state);
      if (here) {
        parent = here.parent ?? here.page;
        continue;
      }
      const reason = stepAt(j, s.n)?.reason;
      const detail = reason ?? j.reason;
      entries.push({
        page: s.page ?? `${j.name}-${String(s.n).padStart(2, "0")}`,
        state,
        ...(parent ? { parent } : {}),
        expected: EXPECTED,
        present: [],
        reasons: [
          {
            code: s.status === "done" ? (s.page ? "absent" : "not-collected") : reason && CUT_SHORT.test(reason) ? "timeout" : "not-reached",
            ...(detail && s.status !== "done" ? { detail } : {}),
          },
        ],
      });
    }
  }
  if (!entries.length) return undefined;
  const settled = entries.map(settle);
  return { v: 1, status: overall(settled), entries: settled };
}

/** The audit's diagnostic held against the captures on disk NOW: one deleted, edited or collected
 *  again since the audit read it no longer supports what is decided from it. Unchanged where
 *  the captures are not (an audit JSON folded on another machine), undefined where the audit
 *  carries no diagnostic. */
export function recheckCollection(audit: AuditResult, root = "."): CollectionDiagnostic | undefined {
  const diag = audit.scope.collection;
  if (!diag || !existsSync(join(root, PAGES_DIR))) return diag;
  const owners = ownersOf(root, snapshotIds(root));
  const entries = diag.entries.map((e) => {
    if (e.status === "missing") return e;
    const now = inspect(root, e.page, owners);
    const added = now.reasons.filter((r) => !e.reasons.some((x) => same(x, r)));
    if (now.evidence !== e.evidence) added.unshift({ code: "changed" });
    return added.length ? settle({ ...e, present: e.present.filter((x) => now.present.includes(x)), reasons: [...e.reasons, ...added] }) : e;
  });
  return { v: 1, status: overall(entries), entries };
}

/** A new diagnostic of captures some of which were read earlier, by the audit this one was merged into:
 *  one that has changed since, or is gone, is not the evidence of what that audit found. `read`: those
 *  read now. */
export function heldToRead(now: CollectionDiagnostic, before: CollectionDiagnostic | undefined, read: readonly string[]): CollectionDiagnostic {
  const then = new Map((before?.entries ?? []).map((e) => [e.page, e.evidence]));
  const entries = now.entries.map((e) => {
    const evidence = read.includes(e.page) ? undefined : then.get(e.page);
    return evidence && e.evidence && evidence !== e.evidence ? settle({ ...e, evidence, reasons: [{ code: "changed" as const }, ...e.reasons] }) : e;
  });
  const gone = (before?.entries ?? []).filter((e) => e.reasons.some((r) => r.code === "absent") && !now.entries.some((x) => x.page === e.page));
  const all = [...entries, ...gone];
  return { v: 1, status: overall(all), entries: all };
}

/** The audit, every capture of its diagnostic tied to the page it is a capture of. `pagesOf` owns that
 *  answer: another viewport or state recorded under an id of its own is its page, seen otherwise (#286).
 *  Asked when the diagnostic is read rather than written into it, so one recorded earlier says it too. */
export function withCapturesOfPages(audit: AuditResult): AuditResult {
  const diag = audit.scope.collection;
  if (!diag) return audit;
  const parents = new Map(pagesOf(audit).flatMap((p) => (p.parent !== undefined ? [[p.id, p.parent] as const] : [])));
  let moved = false;
  const entries = diag.entries.map((e) => {
    const up = parents.get(e.page) ?? e.parent;
    // A state tied to another capture of a page belongs to that page.
    const parent = up === undefined ? up : (parents.get(up) ?? up);
    if (parent === e.parent) return e;
    moved = true;
    return { ...e, parent };
  });
  return moved ? { ...audit, scope: { ...audit.scope, collection: { ...diag, entries } } } : audit;
}

/** Is this evidence no longer the evidence that was collected: edited, replaced or removed since,
 *  or belonging to another page or collection? A gap of the collection itself (a probe skipped, a
 *  file never recorded, no manifest) is not: what was read is still what is there. A probe measured
 *  at the wrong width is such a gap too, though it is filed as a mismatch. */
const isOutdated = (r: CollectionReason): boolean =>
  r.code === "changed" || r.code === "stale" || r.code === "absent" || (r.code === "mismatch" && !r.artefact?.startsWith("probe:"));

/** The pages whose evidence, or that of one of their states, is no longer what the audit read. */
export function outdatedPages(audit: AuditResult): Set<string> {
  const entries = withCapturesOfPages(audit).scope.collection?.entries ?? [];
  return new Set(entries.filter((e) => e.reasons.some(isOutdated)).map((e) => e.parent ?? e.page));
}

const NEVER_READ: ReadonlySet<CollectionReason["code"]> = new Set(["not-collected", "not-reached", "timeout"]);

/** The pages the sample requires, whether a scan or the configuration declared it, that no capture
 *  stands for. They are in no list of the pages audited, which is how they used to go unnoticed. */
export function uncollectedPages(audit: AuditResult): string[] {
  return (audit.scope.collection?.entries ?? [])
    .filter((e) => e.state === INITIAL_STATE && e.status === "missing" && e.reasons.some((r) => !r.artefact && NEVER_READ.has(r.code)))
    .map((e) => e.page);
}

/** The identity of everything captured for one page, its states included, as it stands now; undefined
 *  when part of it has none. Edited, replaced or removed evidence changes it (#271). */
export function collectionIdentity(audit: AuditResult, page: string): string | undefined {
  const entries = (audit.scope.collection?.entries ?? []).filter((e) => e.page === page || e.parent === page);
  if (!entries.length || entries.some((e) => !e.evidence && e.status !== "missing")) return undefined;
  const all = entries.map((e) =>
    [
      e.page,
      e.state,
      e.evidence ?? "missing",
      ...e.reasons
        .filter(isOutdated)
        .map((r) => `${r.code}:${r.artefact ?? ""}`)
        .sort(),
    ].join(" "),
  );
  return `sha256:${createHash("sha256").update(all.sort().join("\n")).digest("hex")}`;
}

// ---- what a test needs ------------------------------------------------------------------------

/** A state reached by acting on the page — the one thing no digest of a page at rest replaces. */
export const INTERACTION = "interaction";

/** The tests whose evidence the harvest subjects do not say: what only an interaction shows, and
 *  what is judged on the rendered picture. Keyed by standard; a pack with no entry of its own
 *  takes the WCAG ones through its mapping. */
const ALSO_NEEDS: Record<string, Record<string, string[]>> = {
  wcag: { "3.2.1": [INTERACTION], "3.2.2": [INTERACTION], "3.3.1": [INTERACTION], "3.3.3": [INTERACTION], "3.3.4": [INTERACTION] },
  rgaa: {
    "4.8": ["sr.json", "screen.png"],
    "4.11": [INTERACTION],
    "4.12": [INTERACTION, "scripts.json"],
    "4.13": [INTERACTION, "sr.json"],
    "7.4": [INTERACTION, "scripts.json"],
    "11.10": [INTERACTION],
    "11.11": [INTERACTION],
    "11.12": [INTERACTION],
    "12.11": [INTERACTION],
  },
};

/** Asked for only where a state called for it and it could not be finished: what Tab goes through in
 *  a dialog a journey opened (src/journey-run.ts). Most states open none and miss nothing. */
const WHERE_CUT: Record<string, Record<string, string>> = { wcag: { "2.4.3": "probe:2.4.3" }, rgaa: { "12.8": "probe:2.4.3" } };

/** The criteria about what happens when a field is used: acting on something else on the page says
 *  nothing of it, so each field a script may listen to has to have been exercised (#256). */
const EACH_FIELD: Record<string, ReadonlySet<string>> = { wcag: new Set(["3.2.1", "3.2.2"]), rgaa: new Set(["7.4"]) };
export const asksEachField = (standard: StandardId, criterion: string): boolean => EACH_FIELD[standard]?.has(criterion) === true;
/** The criteria about what a form says once it refuses an entry: each form that can has to have been
 *  made to (#262). Another form of the page that did says nothing of this one. */
const EACH_FORM: Record<string, ReadonlySet<string>> = { wcag: new Set(["3.3.1", "3.3.3"]), rgaa: new Set(["11.10", "11.11"]) };
const GRAPHIC: Record<string, "alternative" | "functions"> = { "4.8": "alternative", "4.12": "functions", "4.13": "functions" };
/** The errors of this state shown as a field was left, that nothing ties to it: as long as nobody has ruled on
 *  them, what is about the errors of a form has a subject, and one nobody can pass. A message exposed the
 *  way 7.5.2 asks holds back no C of the criteria about status messages. */
const FAR_ERRORS: Record<string, Record<string, "field" | "message">> = {
  wcag: { "3.3.1": "field", "4.1.3": "message" },
  rgaa: { "11.10": "field", "7.5": "message" },
};
export const unattributed = (standard: StandardId, criterion: string, verdict: "C" | "NA", e: CollectionEntry): NonNullable<CollectionEntry["farErrors"]> => {
  const about = FAR_ERRORS[standard]?.[criterion];
  return about ? (e.farErrors ?? []).filter((x) => about === "field" || verdict === "NA" || !x.exposed) : [];
};
/** The controls of a page this criterion is about, and that nothing exercised. */
export const unexercised = (standard: StandardId, criterion: string, e: CollectionEntry): string[] =>
  (asksEachField(standard, criterion)
    ? e.untried
    : EACH_FORM[standard]?.has(criterion)
      ? e.untriedForms
      : // An interactive graphic nobody operated, or whose alternative nobody saw, is not conforming
        // for want of a finding (#254).
        standard === "rgaa" && GRAPHIC[criterion]
        ? e.untriedGraphics?.[GRAPHIC[criterion]]
        : undefined) ?? [];

/** Is this test of a pack about the contrast of the texts as they are drawn (RGAA 3.2)? */
function asksTextContrast({ standard, test }: CollectionQuery): boolean {
  if (isCore(standard)) return false;
  const pack = loadPack(standard);
  const criterion = getCriterion(pack, test) ?? getCriterion(pack, test.slice(0, test.lastIndexOf(".")));
  return criterion?.appliesTo?.ruleIds.includes("rendered-contrast") ?? false;
}

/** The evidence a harvest subject reads. `a|b`: either will do. */
function evidenceOfSubject(id: string): string[] {
  const [kind, what] = id.split(":") as [string, string | undefined];
  if (kind === "rendered") {
    // The probe fills and toggles the page itself; a replayed journey observes the same thing.
    if (what === "4.1.3") return [`probe:4.1.3|${INTERACTION}`];
    if (what && PROBE_KEYS[what]) return [`probe:${what}`];
    return [what === "1.3.4" ? "css.json" : "styles.json"];
  }
  if (kind === "behaviour") return ["scripts.json"];
  if (kind === "sr") return ["sr.json"];
  if (kind === "temporalMedia") return ["media.json"];
  if (kind === "flashes") return ["media.json", FLASH];
  if (kind === "computedColours" || kind === "computedComponents") return ["styles.json"];
  if (kind === "hoverRevealed") return ["css.json", "styles.json"];
  return kind === "doctype" ? ["doctype"] : [];
}

/** The evidence a test needs, the DOM first. `test` is a criterion id (`10.11`) or one of its
 *  tests (`10.11.1`); a WCAG success criterion under the core. Undefined when it does not exist. */
export function requiredEvidence(standard: StandardId, test: string): string[] | undefined {
  let subjects: string[];
  let also: string[];
  let scs = [test];
  let staticTest = false;
  if (isCore(standard)) {
    if (!getSC(test)) return undefined;
    subjects = subjectsForSc(test);
    also = ALSO_NEEDS.wcag![test] ?? [];
  } else {
    const pack = loadPack(standard);
    const dot = test.lastIndexOf(".");
    const whole = getCriterion(pack, test);
    const id = whole ? test : test.slice(0, dot);
    const n = whole ? undefined : test.slice(dot + 1);
    const pc = whole ?? getCriterion(pack, id);
    if (!pc || (n !== undefined && !pc.tests?.[n])) return undefined;
    scs = pc.wcag;
    subjects = subjectsForPackCriterion(standard, id, scs);
    const own = ALSO_NEEDS[standard];
    also = own ? (own[id] ?? []) : scs.flatMap((sc) => ALSO_NEEDS.wcag![sc] ?? []);
    staticTest = n !== undefined && pc.automation?.tests[n] === "static";
  }
  const needs = subjects.flatMap(evidenceOfSubject);
  // A test the pack settles on the markup alone needs the markup — and the probe its criterion
  // is measured by, when there is one: RGAA 10.12.1 is « static » for its NC, never for a C.
  return [...new Set(["dom.html", ...(staticTest ? needs.filter((x) => x.startsWith("probe:")) : needs), ...also])];
}

/** The evidence a criterion's SUBJECT is looked for in. An empty harvest over it says the subject
 *  is not there; what else its tests need is about judging it, and has nothing to judge then. */
export function harvestEvidence(standard: StandardId, criterion: string): string[] {
  const subjects = isCore(standard)
    ? subjectsForSc(criterion)
    : subjectsForPackCriterion(standard, criterion, getCriterion(loadPack(standard), criterion)?.wcag ?? []);
  return [...new Set(["dom.html", ...subjects.flatMap(evidenceOfSubject)])];
}

export interface CollectionQuery {
  standard: StandardId;
  /** `10.11.1`, or the criterion `10.11`; a success criterion under the WCAG core. */
  test: string;
  /** A page id, or the snapshot id of a journey state. */
  page: string;
  /** `initial` or `<journey>#<step>`. Left out, the page as a whole: its own capture, and for a
   *  test that needs an interaction every state its journeys declare on it. */
  state?: string;
  /** Viewport width, in CSS pixels. Left out, whatever width the evidence was taken at. */
  viewport?: number;
}

export interface CollectionAnswer {
  /** Everything this test needs was collected, whole, for this page, state and viewport. It says
   *  the test CAN be judged, never that it passed. */
  sufficient: boolean;
  /** The status of the capture the answer is about; `missing` when there is none. */
  status: CollectionStatus;
  required: string[];
  missing: string[];
  /** Why each missing piece is missing, with the page and state it is missing from. */
  reasons: (CollectionReason & { page?: string; state?: string })[];
  /** The evidence ids the answer rests on. */
  evidence: string[];
}

/** « Is the collection sufficient for test X on page P, in state S, at viewport V? » Fails
 *  closed: no diagnostic, an unknown test, a page or state nobody captured all answer no. */
export function collectionFor(audit: AuditResult, q: CollectionQuery): CollectionAnswer {
  const entries = audit.scope.collection?.entries ?? [];
  const entry = entries.find((e) =>
    q.state === undefined ? e.page === q.page : e.state === q.state && (e.page === q.page || e.parent === q.page || (!e.parent && e.status === "missing")),
  );
  const criterion = isCore(q.standard) ? q.test : q.test.split(".").slice(0, 2).join(".");
  const cut = WHERE_CUT[q.standard]?.[criterion];
  const known = requiredEvidence(q.standard, q.test) ?? [];
  const untried = entry ? unexercised(q.standard, criterion, entry) : [];
  const required = [
    ...known,
    ...(cut && known.length && entry?.reasons.some((r) => r.artefact === cut) ? [cut] : []),
    ...(untried.length && !known.some((x) => x.split("|").includes(INTERACTION)) ? [INTERACTION] : []),
  ];
  if (!entry || !required.length)
    return {
      sufficient: false,
      status: entry?.status ?? "missing",
      required,
      missing: required,
      reasons: [{ code: "not-collected", detail: required.length ? "no collection diagnostic for this page and state" : `unknown test ${q.test}` }],
      evidence: [],
    };

  const reasons: CollectionAnswer["reasons"] = [];
  const explain = (e: CollectionEntry, list: CollectionReason[]): void => {
    for (const r of list)
      if (!reasons.some((x) => same(x, r) && x.page === e.page && x.state === e.state)) reasons.push({ ...r, page: e.page, state: e.state });
  };
  const whole = (e: CollectionEntry): CollectionReason[] => e.reasons.filter((r) => !r.artefact);
  /** What stands against one piece of evidence in one capture. */
  const against = (e: CollectionEntry, x: string): CollectionReason[] => {
    const found = e.reasons.filter((r) => r.artefact === x || r.artefact === fileOf(x));
    return found.length || e.present.includes(x) ? found : [{ code: "not-collected", artefact: x }];
  };
  const used = new Set<CollectionEntry>([entry]);

  const interaction = (): boolean => {
    if (entry.interacted) return true;
    // A page at rest shows no interaction; its journeys may have, all of those declared on it.
    const states = q.state === undefined && entry.state === INITIAL_STATE ? entries.filter((e) => e.state !== INITIAL_STATE) : [];
    const here = states.filter((e) => e.parent === entry.page || (!e.parent && e.status === "missing"));
    const open = here.filter((e) => whole(e).length || against(e, "dom.html").length);
    for (const e of open) explain(e, [...whole(e), ...(whole(e).length ? [] : against(e, "dom.html"))]);
    const done = here.filter((e) => e.interacted);
    if (!done.length) explain(entry, [{ code: "not-collected", artefact: INTERACTION }]);
    for (const e of done) used.add(e);
    return done.length > 0 && !open.length;
  };

  explain(entry, whole(entry));
  if (untried.length)
    explain(entry, [
      { code: "not-collected", artefact: INTERACTION, detail: `never exercised: ${untried.slice(0, 3).join(", ")}${untried.length > 3 ? "…" : ""}` },
    ]);
  const missing = required.filter((need) => {
    const options = need.split("|");
    const direct = options.filter((o) => o !== INTERACTION);
    if (!whole(entry).length && direct.some((o) => !against(entry, o).length)) return false;
    if (options.includes(INTERACTION) && interaction() && !untried.length) return false;
    for (const o of direct) explain(entry, against(entry, o));
    return true;
  });
  // A PROBE SPEAKS FOR WHAT WAS ON SCREEN (#258): what a dialog holds that no state opened has been
  // measured by none, although the probe ran.
  const unopened = audit.scope.pageCoverage?.[entry.page]?.unexplored ?? [];
  for (const need of required) {
    if (missing.includes(need) || !need.startsWith("probe:") || !unopened.includes(STRESS_RULES[need.slice(6)] ?? "")) continue;
    missing.push(need);
    explain(entry, [{ code: "not-collected", artefact: need, detail: "the page holds a dialog, a panel or a slide that no captured state shows" }]);
  }
  // …and a capture says nothing of the contrast of a text it does not show (#264). Only of one that
  // would fail, or has no measure: a hidden text whose colours are known and sufficient is not there.
  if (
    required.includes("styles.json") &&
    !missing.includes("styles.json") &&
    asksTextContrast(q) &&
    unopened.some((id) => renderedRulesFor("1.4.3").includes(id))
  ) {
    missing.push("styles.json");
    const detail = "the page holds a text that no captured state shows, and whose contrast is insufficient or could not be measured";
    explain(entry, [{ code: "not-collected", artefact: "styles.json", detail }]);
  }
  const blocked = whole(entry).length > 0;

  // THE VIEWPORT: what was measured has to have been measured at that width. The DOM is asked
  // only when nothing else is, since it is the same document at every width.
  if (q.viewport !== undefined) {
    const widthOf = (x: string): number | undefined => (x === "probe:1.4.10" ? 320 : entry.viewport?.width);
    const measured = required.filter((x) => x !== "dom.html");
    for (const x of measured.length ? measured : required) {
      if (widthOf(x) === q.viewport || missing.includes(x)) continue;
      missing.push(x);
      explain(entry, [{ code: "mismatch", artefact: x, detail: `collected at ${widthOf(x) ?? "an unrecorded"}px, not ${q.viewport}px` }]);
    }
  }
  return {
    sufficient: !blocked && !missing.length,
    status: entry.status,
    required,
    missing: blocked ? required : missing,
    reasons,
    evidence: [...used].flatMap((e) => (e.evidence ? [e.evidence] : [])),
  };
}

/** A reason code in words, for whoever else reports one (src/verdict-support.ts). */
export const collectionReasonLabel = (code: CollectionReasonCode, lang: Lang): string => L[lang].code[code];

// ---- in words -----------------------------------------------------------------------------------

const L = {
  fr: {
    status: { complete: "complète", partial: "partielle", missing: "manquante", error: "en erreur" } as Record<CollectionStatus, string>,
    code: {
      absent: "supprimée depuis la collecte",
      "not-collected": "non collectée",
      empty: "vide",
      truncated: "tronquée",
      corrupt: "illisible",
      mismatch: "incohérente",
      stale: "périmée (collecte précédente)",
      changed: "recollectée depuis l'audit",
      loading: "chargement non terminé",
      consent: "contenu tiers bloqué faute de consentement",
      timeout: "délai dépassé",
      "probe-skipped": "mesure non faite",
      "not-reached": "état non atteint",
      "not-read": "présente mais non lue par cet audit",
      "no-manifest": "sans manifeste (ancien format ou collecte interrompue)",
      "legacy-format": "ancien format",
    } as Record<CollectionReasonCode, string>,
    initial: "état initial",
    line: (n: number, parts: string) => `Collecte des preuves : ${n} page(s) et état(s) attendus — ${parts}.`,
    title: "J. Collecte des preuves — intégrité et complétude",
    short: "Collecte des preuves",
    intro:
      "Ce tableau qualifie les preuves, pas les critères : une collecte complète ne vaut pas conformité, et une preuve manquante ne rend aucun critère non applicable. Une non-conformité démontrée reste établie. « Tests non couverts » liste les critères dont les preuves requises n'ont pas toutes été collectées pour cette page et cet état.",
    columns: ["Page", "État", "Viewport", "Collecte", "Motifs", "Tests non couverts"],
    all: "tous",
    none: "aucun",
  },
  en: {
    status: { complete: "complete", partial: "partial", missing: "missing", error: "error" } as Record<CollectionStatus, string>,
    code: {
      absent: "deleted since the collection",
      "not-collected": "not collected",
      empty: "empty",
      truncated: "truncated",
      corrupt: "unreadable",
      mismatch: "inconsistent",
      stale: "stale (an earlier collection)",
      changed: "collected again since the audit",
      loading: "still loading",
      consent: "third-party content blocked without consent",
      timeout: "timed out",
      "probe-skipped": "not measured",
      "not-reached": "state not reached",
      "not-read": "on disk but not read by this audit",
      "no-manifest": "no manifest (older format, or an interrupted collection)",
      "legacy-format": "older format",
    } as Record<CollectionReasonCode, string>,
    initial: "initial state",
    line: (n: number, parts: string) => `Evidence collection: ${n} page(s) and state(s) expected — ${parts}.`,
    title: "J. Evidence collection — integrity and completeness",
    short: "Evidence collection",
    intro:
      "This table qualifies the evidence, not the criteria: a complete collection is not conformity, and missing evidence makes no criterion not applicable. A demonstrated non-conformity stands. “Tests not covered” lists the criteria whose required evidence was not all collected for this page and state.",
    columns: ["Page", "State", "Viewport", "Collection", "Reasons", "Tests not covered"],
    all: "all",
    none: "none",
  },
};

const STATUSES: CollectionStatus[] = ["complete", "partial", "missing", "error"];

/** Reasons in words, one clause per kind: `not measured: probe:2.4.7 (…)`. */
function reasonText(e: CollectionEntry, lang: Lang): string {
  const s = L[lang];
  const fr = lang === "fr";
  const byCode = new Map<CollectionReasonCode, string[]>();
  for (const r of e.reasons) {
    const artefact = r.artefact ? `\`${r.artefact}\`` : "";
    const what = artefact && r.detail ? `${artefact} (${r.detail})` : artefact || (r.detail ?? "");
    byCode.set(r.code, [...(byCode.get(r.code) ?? []), ...(what ? [what] : [])]);
  }
  return [...byCode].map(([code, what]) => s.code[code] + (what.length ? (fr ? " : " : ": ") + what.join(", ") : "")).join(fr ? " ; " : "; ");
}

/** One sentence: how many captures are expected, and how many in each status. */
export function collectionLine(diag: CollectionDiagnostic, lang: Lang): string {
  const parts = STATUSES.flatMap((st) => {
    const n = diag.entries.filter((e) => e.status === st).length;
    return n ? [`${n} ${L[lang].status[st]}`] : [];
  });
  return L[lang].line(diag.entries.length, parts.join(", "));
}

/** The sentence, then one line per capture that is not complete — what `verify` and `check` print. */
export function collectionLines(diag: CollectionDiagnostic, lang: Lang, max = 20): string[] {
  const open = diag.entries.filter((e) => e.status !== "complete");
  const shown = open.slice(0, max).map((e) => {
    const state = e.state === INITIAL_STATE ? "" : ` [${e.state}]`;
    return `  - ${e.page}${state} — ${L[lang].status[e.status]} — ${reasonText(e, lang)}`;
  });
  return [collectionLine(diag, lang), ...shown, ...(open.length > shown.length ? [`  … +${open.length - shown.length}`] : [])];
}

/** The report's table, in cells both renderers share. Undefined when the audit carries none. */
export function collectionModel(audit: AuditResult, standard: StandardId, lang: Lang) {
  const diag = audit.scope.collection;
  if (!diag) return undefined;
  const s = L[lang];
  const ids = isCore(standard) ? allSC().map((c) => c.sc) : allCriteria(loadPack(standard)).map((c) => c.id);
  const rows = diag.entries.map((e) => {
    // Asked of the page as a whole for a page, of the state itself for a state.
    const q = { standard, page: e.page, ...(e.state === INITIAL_STATE ? {} : { state: e.state }) };
    const open = ids.filter((test) => !collectionFor(audit, { ...q, test }).sufficient);
    return [
      e.page,
      e.state === INITIAL_STATE ? s.initial : e.state,
      e.viewport ? `${e.viewport.width}×${e.viewport.height}` : "—",
      s.status[e.status],
      reasonText(e, lang) || "—",
      open.length === ids.length ? s.all : open.length ? open.map((id) => `\`${id}\``).join(" · ") : s.none,
    ];
  });
  return { title: s.title, short: s.short, line: collectionLine(diag, lang), intro: s.intro, columns: s.columns, rows };
}
