// PAGE SNAPSHOT — the shared primitive the rendered tier is built on.
//
// The static engine sees SOURCE; `scan` drives its own browser and keeps only findings.
// Neither leaves behind an artefact that (a) is a real rendered page, (b) knows WHICH page
// it is, and (c) can be re-audited later, offline, with no browser. That artefact is a
// snapshot, and it is what lets CI decide rendering criteria without a browser and lets a
// report speak page by page.
//
//   .ultra11y/pages/<page-id>/
//     meta.json     page identity + provenance (id, name, url, route, auth, sources…)
//     dom.html      documentElement.outerHTML, prefixed with the usual capture comment
//     styles.json   computed-style digest, joined to the DOM by document-order index
//     boxes.json    bounding boxes, same join key
//     axtree.json   accessibility tree as the browser computed it (Chromium, src/screen-reader.ts)
//     sr.json       what a screen reader would announce, in reading order — derived from
//                   axtree.json alone when it is written, never measured separately
//     media.json    the page's media (tracks, captions, transcripts found in the DOM) and the
//                   flash measure of a short viewport recording (src/media.ts)
//     scripts.json  what the page's scripts DID during the capture window — listeners, inline
//                   handlers, ARIA mutations, live regions, timers, moving content, scripts and
//                   stylesheets loaded (src/behaviour.ts); same join key, verified per entry
//     manifest.json which files this collection wrote, each with its hash, and the page, state,
//                   viewport and date they belong to (written last)
//     screen.png    viewport screenshot (pixel tier — shares boxes.json's coordinates)
//     screen-320.png   the page at the 320px reflow viewport, as the probe measured it (#184)
//     screen-spacing.png  the page under the raised text spacing, when that took something away
//     screen-zoom.png  the page at 200 %, when that took something away (probes.json says how)
//     screen-full.png  the whole page, height-bounded, when it is taller than the viewport —
//                   what a reviewer judges; never read by a rule
//
// `dom.html` is deliberately an ORDINARY capture: it carries the same
// `<!-- ultra11y:capture … -->` provenance comment the render engine writes on a component, so the
// existing `audit` path ingests it with no special case. Two differences matter:
//   • it is a FULL document (a component capture is a fragment), so `scope: "page"` rules —
//     html-lang, title, viewport — actually run on it. That is where RGAA 8.3/8.5/8.6 and
//     the theme-12 criteria become decidable at all.
//   • its provenance carries `page` + `url`, which is what makes per-page attribution
//     possible downstream.
//
// JOIN KEY. styles/boxes/axtree index elements by DOCUMENT-ORDER ORDINAL, not by selector:
// a selector would have to survive serialization and re-parsing, an ordinal does not. Each
// entry repeats its `tag` so the join can be VERIFIED (`alignedStyles`); on any mismatch the
// whole digest is refused rather than silently mis-attributing a style to the wrong element.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { SCRIPTS_VERSION } from "./behaviour.js";
import { formatCaptureComment } from "./capture.js";
import { CONSENT_STATES, type ConsentState } from "./consent.js";
import { parseHtml } from "./parse/html.js";
import type { Doc } from "./parse/html.js";
import { announce } from "./screen-reader.js";
import type {
  AxNode,
  BoxDigest,
  BoxEntry,
  ContextObservation,
  CssDigest,
  DialogObservation,
  MediaDigest,
  ReflowMeasure,
  StressShot,
  UnsureMeasure,
  TabStop,
  RenderSignals,
  ScriptsDigest,
  SrDigest,
  StyleDigest,
  StyleEntry,
  ZoomMeasure,
} from "./types.js";

export type { AxNode, BoxDigest, BoxEntry, CssDigest, RenderSignals, ScriptsDigest, StyleDigest, StyleEntry };

export const SNAPSHOT_VERSION = 1;

// The format of `scripts.json` lives with its collector (src/behaviour.ts), like PROBES_VERSION.
export { SCRIPTS_VERSION };

// The coverage contract that travels inside `probes.json` lives with the probes that write it
// (src/probes.ts) and is re-exported here, where the format is defined, so a reader of either
// module finds it.
export { PROBES_VERSION, WALK_DEPENDENT_SCS } from "./probes.js";
export const PAGES_DIR = ".ultra11y/pages";

export interface SnapshotViewport {
  width: number;
  height: number;
}

export interface SnapshotMeta {
  v: number;
  id: string; // stable slug — the page identity, and the directory name
  name: string; // human page name, shown in the report
  url: string;
  /** The address asked for, when the page wrote another one over it as it started: which page it is
   *  (src/page-ids.ts). Absent = `url` says it. */
  requested?: string;
  route?: string; // framework route pattern when the producer knows it (e.g. /blog/[slug])
  auth?: boolean; // the page sits behind authentication
  viewport?: SnapshotViewport;
  capturedAt?: string; // ISO timestamp SUPPLIED by the producer — never invented here
  runner?: string; // "playwright" | "cypress" | "dev" | "scan"
  /** The document's doctype declaration, verbatim. Recorded separately because `dom.html` is
   *  `documentElement.outerHTML`, which does not contain it — so without this field the
   *  criterion that asks about the doctype has no evidence at all. Empty string = the page
   *  genuinely had none; absent = this capture predates the field. Those are NOT the same
   *  claim, and the adjudication harvest keeps them apart. */
  doctype?: string;
  // Repo source files that rendered this page, when the producer can attribute them
  // (a Next route file, the components a test imported). Drives per-page attribution of
  // SOURCE findings — see src/pages.ts.
  sources?: string[];
  notes?: string;
  /** The page was collected while it still declared itself loading — `aria-busy="true"`, an
   *  indeterminate progress bar, a « Chargement… » standing for the content — after the
   *  producer had waited as long as it was allowed to. The markers it still carried, named.
   *  Absent = ready (or a producer that predates the check). Such a capture is reported
   *  « capture en état de chargement » and never concludes a conformity by silence: the
   *  content it would have been about was not on the page. */
  loading?: string[];
  /** The consent state the page was captured in (#184). `"none"`: consent placeholders or a
   *  consent banner were on the page — the capture never accepted cookies, so third-party
   *  content shows as its placeholder (src/consent.ts). Any other value comes from the journey
   *  step that answered (`CONSENT_STATES`): consent is never accepted by default. Absent = no consent manager seen (or a producer
   *  that predates the field). */
  consent?: ConsentState;
  /** The consent markers seen, as « kind vendor selector » (CONSENT_STATE). */
  consentMarkers?: string[];
  /** The open `<dialog>`s that are modal (`showModal()`), by document-order ordinal: what lies
   *  outside one is inert. Empty = the open dialogs are not modal. Absent = no open dialog, or a
   *  capture that predates the field, which then says nothing either way. */
  modals?: number[];
  /** The journey step this page state was recorded at (`journey run`, src/journey-run.ts):
   *  the journey's name, the step (0 is the start page), the action it performed, and whether the journey
   *  was replayed with the keyboard alone. Absent on every other producer's capture. */
  journey?: SnapshotJourney;
}

export interface SnapshotJourney {
  name: string;
  step: number;
  action: string;
  keyboard: boolean;
}

/** What the LIVE probes measured on this page, when the producer ran them. Persisted beside
 *  the DOM because the audit that folds them runs later, in another process, over the whole
 *  `.ultra11y/pages` tree — a measurement that lives only in the producer's memory decides
 *  nothing. `probed` is the load-bearing half: the absence of a hit means "nothing found"
 *  only for the criteria that were actually looked at. */
export interface SnapshotProbes {
  /** The coverage contract this file was written against. See PROBES_VERSION. */
  v?: number;
  focusVisible?: { selector: string; html: string; detail: string }[];
  /** 2.4.11 — the focused component entirely hidden behind author-created content.
   *
   *  NAMED HERE BECAUSE A FAMILY THE FORMAT DOES NOT NAME IS A SILENT CONFORMITY. Every
   *  producer already wrote this array into `probes.json` (the file is the payload, verbatim),
   *  and `probed` already credited 2.4.11 — but neither this interface nor `probeFindings`
   *  knew the key, so a real obstruction measured in a browser came back `C` from the offline
   *  re-audit. A false positive gets argued away in review; a false CONFORME is what a
   *  declaration of accessibility then repeats. */
  focusObscured?: { selector: string; html: string; detail: string }[];
  /** 12.8 — where Tab stopped in this state, in order, and what was drawn then. */
  tabStops?: TabStop[];
  hover?: { selector: string; html: string; detail: string }[];
  reflowZoom?: { selector: string; html: string; detail: string }[];
  textSpacing?: { selector: string; html: string; detail: string }[];
  /** 2.1.2 — focus that Tab cannot move off. Same story as `focusObscured`, and the more
   *  expensive one to lose: a keyboard trap is a `bloquant`. */
  keyboardTrap?: { selector: string; html: string; detail: string }[];
  /** 4.1.3 — content updated by an interaction and landing outside any live region. */
  liveRegion?: { selector: string; html: string; detail: string }[];
  /** Journey observations (`journey run`): a control Tab never reached (2.1.1), focus not
   *  moved into a dialog or not returned to its trigger (2.4.3), an error tied to no field
   *  (3.3.1). Written by the journey replay only. */
  keyboardUnreachable?: { selector: string; html: string; detail: string }[];
  dialogFocus?: { selector: string; html: string; detail: string }[];
  /** What happened to a dialog at this step, defect or not: the evidence of 12.8 and 12.9. */
  dialogs?: DialogObservation[];
  /** What each action did to this page, defect or not: the evidence of 7.4. One that replaced the
   *  page is recorded on the state it left, where the control is. */
  contexts?: ContextObservation[];
  /** …and those that are defects: 3.2.1 on taking the focus, 3.2.2 on changing a value. */
  contextOnFocus?: { selector: string; html: string; detail: string }[];
  contextOnInput?: { selector: string; html: string; detail: string }[];
  errorUnassociated?: { selector: string; html: string; detail: string }[];
  /** The three stresses applied to a FILLED input, each folding onto the criterion its own
   *  stress evidences (320px reflow 1.4.10, 200% zoom 1.4.4, text spacing 1.4.12). */
  inputOverflowReflow?: { selector: string; html: string; detail: string }[];
  inputOverflowZoom?: { selector: string; html: string; detail: string }[];
  inputOverflowSpacing?: { selector: string; html: string; detail: string }[];
  /** `widening` — the outermost boxes wider than the 320px viewport, when the producer named them. */
  zoom?: ZoomMeasure;
  reflow?: ReflowMeasure;
  reflowLost?: { selector: string; html: string; detail: string }[];
  unsure?: UnsureMeasure[];
  probed?: string[];
  /** Why a probe did not run — or did not FINISH — when it did not. The complement of
   *  `probed`, carried for the report and never for a verdict. */
  skipped?: { sc: string; why: string }[];
}

export interface Snapshot {
  meta: SnapshotMeta;
  dom: string;
  styles?: StyleDigest;
  boxes?: BoxDigest;
  axtree?: AxNode;
  /** What a screen reader would announce, derived from `axtree` (set on READ; `writeSnapshot`
   *  derives it itself, so a producer never supplies a second copy that could disagree). */
  sr?: SrDigest;
  /** The media and flash measure (`media.json`), when the producer ran them. */
  media?: MediaDigest;
  css?: CssDigest;
  /** What the live probes measured, when the producer ran them. */
  probes?: SnapshotProbes;
  /** What axe-core found on this page, when the producer ran it. See RenderSignals.axe. */
  axe?: RenderSignals["axe"];
  /** What the page's scripts did during the capture window (`scripts.json`), when the producer
   *  recorded it. See ScriptsDigest. */
  scripts?: ScriptsDigest;
  /** Path of the screenshot on disk, relative to the snapshot dir. Set on READ. */
  screenshot?: string;
  /** The screenshot's bytes, base64, as a producer hands them over. Set on WRITE — a
   *  producer holds bytes, not a path. `writeSnapshot` turns it into `screen.png`. */
  screenshotBase64?: string;
  /** The whole page, height-bounded, base64 — written as `screen-full.png`. For the reader of
   *  the report; the pixel tier keeps the viewport shot, whose coordinates match boxes.json. */
  screenshotFullBase64?: string;
  /** Path of the full-page screenshot on disk, relative to the snapshot dir. Set on READ. */
  screenshotFull?: string;
  /** The page under each stress, base64, as the probe measured it, by the name it is written under:
   *  `screen-320.png` (#184), `screen-spacing.png` (#259), `screen-zoom.png` (#267). For the reviewer of a finding; never read
   *  by a rule. */
  shotsBase64?: Partial<Record<StressShot, string>>;
  /** Path of the 320px screenshot on disk, relative to the snapshot dir. Set on READ. */
  screenshot320?: string;
}

/** What the browser-side collector (`COLLECT_SNAPSHOT`) returns. Every snapshot producer —
 *  the E2E integrations (ultra11y/playwright, ultra11y/cypress), `scan` — evaluates that one string and gets this
 *  shape back, so the format has exactly one definition and cannot drift per producer. */
export interface CollectedPage {
  dom: string;
  styles?: StyleDigest;
  boxes?: BoxDigest;
  css?: CssDigest;
  title?: string;
  lang?: string;
  url?: string;
  viewport?: SnapshotViewport;
  /** The document's doctype declaration, verbatim, or `""` when the browser parsed none.
   *  `dom` is `documentElement.outerHTML`, which does not contain it, so this is the only
   *  place it survives the trip out of the browser (see SnapshotMeta.doctype). */
  doctype?: string;
  /** The loading markers still on the page when it was collected (LOADING_STATE); empty or
   *  absent when it was ready. */
  loading?: string[];
  /** The consent placeholders and banners on the page (CONSENT_STATE); empty or absent when
   *  it showed none. */
  consent?: string[];
  /** See SnapshotMeta.modals. */
  modals?: number[];
  /** The document's scroll height — whether a full-page screenshot adds anything. */
  docHeight?: number;
  /** The behaviour digest, when the producer opened a capture window after collecting
   *  (src/behaviour.ts) — not part of COLLECT_SNAPSHOT itself, which is synchronous. */
  scripts?: ScriptsDigest;
  /** The accessibility tree, read through the DevTools protocol right after collecting
   *  (src/screen-reader.ts) — Chromium only, so absent from any other producer. */
  axtree?: AxNode;
  /** The media inventory and flash measure (src/media.ts), when the producer ran them. */
  media?: MediaDigest;
}

// ---- page identity --------------------------------------------------------------------

/** A stable, filesystem-safe page id derived from a URL path. Accent-folded and
 *  lowercased so `/Accès` and `/acces` land on one id. The root path is the home page. */
export function slugifyPageId(input: string): string {
  let path = input;
  try {
    // PERCENT-DECODE FIRST. `new URL()` encodes non-ASCII into the pathname, so `/Accès`
    // arrives as `/Acc%C3%A8s` and slugifying that yields `acc-c3-a8s` — the raw UTF-8 bytes
    // spelled out as a directory name, unreadable in a report and different from the id the
    // same path produces when it is not a URL. Accented routes are the norm on the sites this
    // tool exists to audit, so decode before folding. A malformed sequence keeps the raw form
    // rather than throwing.
    path = new URL(input).pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      /* malformed percent-escape — fold what we have */
    }
  } catch {
    /* not a URL — slugify the raw string */
  }
  const slug = path
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug) return slug;
  return path === "/" || path === "" ? "accueil" : "page";
}

/** The page id for a scanned target. A served URL slugifies from its PATH, which is the
 *  identity a reader recognises (`/nous-contacter` → `nous-contacter`). A local HTML file
 *  has no meaningful path — slugifying it would name the directory after the absolute path
 *  on whoever's machine ran the scan — so it slugifies from the FILE NAME instead. */
export function pageIdFor(url: string): string {
  if (/^https?:\/\//i.test(url)) return slugifyPageId(url);
  const base = url.split(/[\\/]/).pop() ?? url;
  return slugifyPageId(base.replace(/\.x?html?$/i, "")) || "page";
}

/** Is this the name a page has from its address: the plain one, or the one it has when another page
 *  holds that (src/page-ids.ts)? */
export function namesPage(id: string, url: string): boolean {
  const plain = pageIdFor(url);
  return id === plain || (id.startsWith(`${plain}-`) && /^[0-9a-f]{8}$/.test(id.slice(plain.length + 1)));
}

// ---- validation (a producer is untrusted input) -----------------------------------------

export interface SnapshotIssue {
  path: string;
  message: string;
}

export interface SnapshotValidation {
  ok: boolean;
  issues: SnapshotIssue[];
  meta?: SnapshotMeta;
}

// An id becomes a directory name, so it must not be able to traverse out of the pages dir.
const ID_RE = /^[a-z0-9][a-z0-9-]*$/i;

export function validateSnapshotMeta(raw: unknown): SnapshotValidation {
  const issues: SnapshotIssue[] = [];
  const err = (path: string, message: string): void => {
    issues.push({ path, message });
  };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    err("meta", "meta must be an object { v, id, name, url, … }");
    return { ok: false, issues };
  }
  const m = raw as Record<string, unknown>;

  const v = typeof m.v === "number" ? m.v : Number.NaN;
  if (!Number.isFinite(v) || v < 1) err("meta.v", "v must be a positive integer snapshot-format version");
  // Refuse to READ a format from the future rather than misinterpreting fields we do not
  // know — the same fail-closed posture the audit schema check takes.
  else if (v > SNAPSHOT_VERSION) err("meta.v", `snapshot format v${v} is newer than this engine understands (v${SNAPSHOT_VERSION}) — upgrade ultra11y`);

  if (typeof m.id !== "string" || !m.id.trim()) err("meta.id", "id must be a non-empty string");
  else if (!ID_RE.test(m.id)) err("meta.id", `id "${m.id}" must match ${ID_RE} (it becomes a directory name)`);

  if (typeof m.name !== "string" || !m.name.trim()) err("meta.name", "name must be a non-empty string");
  if (typeof m.url !== "string" || !m.url.trim()) err("meta.url", "url must be a non-empty string");
  if (m.requested !== undefined && typeof m.requested !== "string") err("meta.requested", "requested must be a string");
  if (m.auth !== undefined && typeof m.auth !== "boolean") err("meta.auth", "auth must be a boolean");
  if (m.route !== undefined && typeof m.route !== "string") err("meta.route", "route must be a string");
  if (m.notes !== undefined && typeof m.notes !== "string") err("meta.notes", "notes must be a string");
  if (m.doctype !== undefined && typeof m.doctype !== "string") err("meta.doctype", "doctype must be a string");
  if (m.loading !== undefined && (!Array.isArray(m.loading) || m.loading.some((s) => typeof s !== "string")))
    err("meta.loading", "loading must be an array of strings");
  if (m.consent !== undefined && !isConsent(m.consent)) err("meta.consent", `consent must be one of ${CONSENT_STATES.join(", ")}`);
  if (m.consentMarkers !== undefined && (!Array.isArray(m.consentMarkers) || m.consentMarkers.some((s) => typeof s !== "string")))
    err("meta.consentMarkers", "consentMarkers must be an array of strings");
  if (m.sources !== undefined && (!Array.isArray(m.sources) || m.sources.some((s) => typeof s !== "string")))
    err("meta.sources", "sources must be an array of strings");
  if (m.modals !== undefined && (!Array.isArray(m.modals) || m.modals.some((i) => !Number.isInteger(i))))
    err("meta.modals", "modals must be an array of integers");
  const j = m.journey as Record<string, unknown> | undefined;
  if (
    j !== undefined &&
    (typeof j !== "object" ||
      j === null ||
      typeof j.name !== "string" ||
      !Number.isInteger(j.step) ||
      typeof j.action !== "string" ||
      typeof j.keyboard !== "boolean")
  )
    err("meta.journey", "journey must be { name: string, step: integer, action: string, keyboard: boolean }");

  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    issues,
    meta: {
      v,
      id: m.id as string,
      name: m.name as string,
      url: m.url as string,
      ...(typeof m.requested === "string" && m.requested ? { requested: m.requested } : {}),
      ...(typeof m.route === "string" ? { route: m.route } : {}),
      ...(typeof m.auth === "boolean" ? { auth: m.auth } : {}),
      ...(m.viewport && typeof m.viewport === "object" ? { viewport: m.viewport as SnapshotViewport } : {}),
      ...(typeof m.capturedAt === "string" ? { capturedAt: m.capturedAt } : {}),
      ...(typeof m.runner === "string" ? { runner: m.runner } : {}),
      // THE FIELD THIS WHITELIST USED TO EAT. Every producer records the doctype — the
      // collector reads it, the Playwright/Cypress path and `scan` both forward it — and it
      // died here, silently, on the way in AND on the way back off disk (this function guards
      // both). So `SnapshotMeta.doctype` was always absent, which the harvest correctly reads
      // as « this capture never looked » — and RGAA 8.1, whose entire subject is that string,
      // was unanswerable on every page of every project. A rebuild-from-whitelist drops what
      // it does not name, so adding a field to the type is only ever half the change.
      ...(typeof m.doctype === "string" ? { doctype: m.doctype } : {}),
      ...(Array.isArray(m.sources) ? { sources: m.sources as string[] } : {}),
      ...(typeof m.notes === "string" ? { notes: m.notes } : {}),
      // Kept only when it says something: an empty list is a page that was ready.
      ...(Array.isArray(m.loading) && m.loading.length ? { loading: m.loading as string[] } : {}),
      // Same whitelist lesson as `doctype`: a field the rebuild does not name dies here.
      ...(isConsent(m.consent) ? { consent: m.consent } : {}),
      ...(Array.isArray(m.consentMarkers) && m.consentMarkers.length ? { consentMarkers: m.consentMarkers as string[] } : {}),
      // An empty list says something here: the open dialogs are not modal.
      ...(Array.isArray(m.modals) ? { modals: m.modals as number[] } : {}),
      ...(j ? { journey: { name: j.name as string, step: j.step as number, action: j.action as string, keyboard: j.keyboard as boolean } } : {}),
    },
  };
}

// ---- IO ---------------------------------------------------------------------------------

export function snapshotDir(root: string, id: string): string {
  return join(root, PAGES_DIR, id);
}

export const MANIFEST_FILE = "manifest.json";
export const MANIFEST_VERSION = 1;

/** Every file `writeSnapshot` may write beside the manifest. */
export const SNAPSHOT_FILES = [
  "meta.json",
  "dom.html",
  "styles.json",
  "boxes.json",
  "axtree.json",
  "sr.json",
  "media.json",
  "css.json",
  "probes.json",
  "axe.json",
  "scripts.json",
  "screen.png",
  "screen-full.png",
  "screen-320.png",
  "screen-spacing.png",
  "screen-zoom.png",
] as const;
/** What an audit reads beside the DOM. */
const SIGNAL_FILES = ["styles.json", "boxes.json", "axtree.json", "sr.json", "media.json", "css.json", "probes.json", "axe.json", "scripts.json"] as const;
const OWN_FILES: ReadonlySet<string> = new Set([MANIFEST_FILE, ...SNAPSHOT_FILES]);

/** What one collection wrote: the identity its evidence is cited and checked by. */
export interface SnapshotManifest {
  v: number;
  /** `sha256:…` over everything below: another collection has another id. */
  evidence: string;
  page: string;
  url: string;
  journey?: SnapshotJourney;
  viewport?: SnapshotViewport;
  capturedAt?: string;
  runner?: string;
  /** `width`: the viewport width of a file not taken at `viewport`. */
  artefacts: Record<string, { sha256: string; bytes: number; width?: number }>;
}

export const sha256 = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** The evidence id a manifest's own content gives. */
export function evidenceId(m: Omit<SnapshotManifest, "evidence">): string {
  const { v, page, url, journey, viewport, capturedAt, runner } = m;
  const artefacts = Object.entries(m.artefacts).sort(([a], [b]) => (a < b ? -1 : 1));
  return `sha256:${sha256(JSON.stringify([v, page, url, journey ?? null, viewport ?? null, capturedAt ?? null, runner ?? null, artefacts]))}`;
}

function manifestOf(meta: SnapshotMeta, files: ReadonlyMap<string, string | Buffer>): string {
  const artefacts: SnapshotManifest["artefacts"] = {};
  for (const f of SNAPSHOT_FILES) {
    const bytes = files.get(f);
    if (bytes !== undefined) artefacts[f] = { sha256: sha256(bytes), bytes: Buffer.byteLength(bytes), ...(f === "screen-320.png" ? { width: 320 } : {}) };
  }
  const body = {
    v: MANIFEST_VERSION,
    page: meta.id,
    url: meta.url,
    ...(meta.journey ? { journey: meta.journey } : {}),
    ...(meta.viewport ? { viewport: meta.viewport } : {}),
    ...(meta.capturedAt ? { capturedAt: meta.capturedAt } : {}),
    ...(meta.runner ? { runner: meta.runner } : {}),
    artefacts,
  };
  return `${JSON.stringify({ evidence: evidenceId(body), ...body }, null, 2)}\n`;
}

/** Everything a snapshot is made of, in memory. A digest that cannot be read throws here, before
 *  anything on disk has changed. */
function serialize(snap: Snapshot): Map<string, string | Buffer> {
  const files = new Map<string, string | Buffer>();
  const json = (name: string, value: unknown): void => {
    if (value) files.set(name, `${JSON.stringify(value)}\n`);
  };
  files.set("meta.json", `${JSON.stringify(snap.meta, null, 2)}\n`);
  const comment = formatCaptureComment({
    v: 1,
    page: snap.meta.id,
    url: snap.meta.url,
    ...(snap.meta.sources?.[0] ? { sourceFile: snap.meta.sources[0] } : {}),
    name: snap.meta.name,
  });
  files.set("dom.html", `${comment}\n${snap.dom}\n`);
  json("styles.json", snap.styles);
  json("boxes.json", snap.boxes);
  json("axtree.json", snap.axtree);
  if (snap.axtree) json("sr.json", announce(snap.axtree));
  json("media.json", snap.media);
  json("css.json", snap.css);
  json("probes.json", snap.probes);
  json("axe.json", snap.axe);
  json("scripts.json", snap.scripts);
  // The screenshot rides in as base64 (a producer has bytes, not a path). It powers the
  // pixel tier — contrast over a gradient or a background image, where the CSSOM has no
  // answer. A screenshot that cannot be decoded must NEVER fail the snapshot: the page is
  // still fully auditable without it, the pixel rule simply declines.
  const png = (name: string, base64: string | undefined): void => {
    if (!base64) return;
    try {
      files.set(name, Buffer.from(base64, "base64"));
    } catch {
      /* every other rule still runs */
    }
  };
  png("screen.png", snap.screenshotBase64);
  png("screen-full.png", snap.screenshotFullBase64);
  for (const [name, base64] of Object.entries(snap.shotsBase64 ?? {})) png(name, base64);
  files.set(MANIFEST_FILE, manifestOf(snap.meta, files));
  return files;
}

/** Where a snapshot is prepared, beside the pages. */
const STAGING = ".snapshot-";

/** Put `fresh` where `dir` is. The previous directory is moved aside first; if the new one cannot take
 *  its place, it comes back. Another writer may take the place meanwhile: try again. */
function swapIn(fresh: string, dir: string, aside: string): void {
  for (let left = 4; ; left--) {
    if (existsSync(dir)) {
      rmSync(aside, { recursive: true, force: true });
      renameSync(dir, aside);
    }
    try {
      renameSync(fresh, dir);
      return;
    } catch (e) {
      if (existsSync(dir) && left > 0) continue;
      if (existsSync(aside) && !existsSync(dir)) renameSync(aside, dir);
      throw e;
    }
  }
}

/** Write a snapshot, returning its directory. The DOM is prefixed with the standard capture
 *  provenance comment (carrying page + url) so `audit` ingests it as an ordinary capture.
 *
 *  A collection REPLACES the previous one: a file this one does not write describes a DOM that is no
 *  longer there. It is written whole beside the pages (never among them: a reader lists that
 *  directory), then takes the place of the previous one, which stays readable until then. */
export function writeSnapshot(root: string, snap: Snapshot): string {
  const files = serialize(snap);
  const dir = snapshotDir(root, snap.meta.id);
  mkdirSync(dirname(dir), { recursive: true });
  const tmp = mkdtempSync(join(dirname(dirname(dir)), STAGING));
  const old = join(tmp, "old");
  try {
    const fresh = join(tmp, "new");
    // What somebody else put beside the evidence is not this collection's to remove.
    if (existsSync(dir)) cpSync(dir, fresh, { recursive: true, filter: (from) => dirname(from) !== dir || !OWN_FILES.has(basename(from)) });
    else mkdirSync(fresh);
    for (const [name, bytes] of files) writeFileSync(join(fresh, name), bytes);
    swapIn(fresh, dir, old);
  } finally {
    // Never the only copy left of the previous snapshot.
    if (existsSync(dir) || !existsSync(old)) rmSync(tmp, { recursive: true, force: true });
  }
  return dir;
}

/** Does this directory hold anything of a snapshot? What somebody put there alone makes none. */
export function holdsSnapshot(dir: string): boolean {
  try {
    return readdirSync(dir).some((f) => OWN_FILES.has(f));
  } catch {
    return false;
  }
}

/** Remove a snapshot: the files a collection writes, then the directory when nothing else is in it. What
 *  somebody put beside the evidence stays. `meta.json` goes last: cut short, it is still known for what it is. */
export function removeSnapshot(dir: string): void {
  for (const f of [...OWN_FILES].filter((f) => f !== "meta.json").concat("meta.json")) rmSync(join(dir, f), { force: true });
  if (!readdirSync(dir).length) rmdirSync(dir);
}

/** A reader starts again this many times, this far apart, when the page is being collected again. */
const READ_TRIES = 6;
const READ_PAUSE_MS = 20;
const pause = (): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, READ_PAUSE_MS);

const bytesOf = (file: string): Buffer | undefined => {
  try {
    return readFileSync(file);
  } catch {
    return undefined;
  }
};

/** The files of ONE collection, held in memory. */
export interface Generation {
  bytes(name: string): Buffer | undefined;
  text(name: string): string | undefined;
  /** The content of a JSON file; undefined when it is absent or cannot be read. */
  json<T>(name: string): T | undefined;
  /** Is this file part of it? It may be one that was not asked for. */
  has(name: string): boolean;
}

/** Read `names` from a snapshot directory, all from one and the same collection.
 *
 *  `writeSnapshot` replaces the whole directory: a reader that opens its files one after the other would
 *  hold the DOM of one collection and the measures of the next. The directory and its manifest are looked
 *  at before and after; when either changed, or when nothing was there (the moment between the two
 *  renames of `swapIn`), everything is read again. Undefined when it never held still, or is gone.
 *
 *  A file edited by hand in place is none of this: the manifest did not move, what is there is read, and
 *  src/collection.ts says that it is not what was collected. Nor does a snapshot need a manifest. */
export function readGeneration(dir: string, names: readonly string[]): Generation | undefined {
  const state = (): string | undefined => {
    const at = statSync(dir, { throwIfNoEntry: false });
    // The time of its last change too: a directory moved aside and back is the same one.
    return at && `${at.ino} ${at.ctimeMs} ${bytesOf(join(dir, MANIFEST_FILE))?.toString("latin1") ?? ""}`;
  };
  const list = (of: string): string[] => {
    try {
      return readdirSync(of);
    } catch {
      return [];
    }
  };
  // Somebody is writing a snapshot when the directory it is prepared in is there (`writeSnapshot`).
  const writing = (): boolean => list(dirname(dirname(dir))).some((f) => f.startsWith(STAGING));
  for (let left = READ_TRIES; left > 0; left--) {
    const before = state();
    if (before !== undefined) {
      const files = new Map(names.map((f) => [f, bytesOf(join(dir, f))] as const));
      const there = new Set(list(dir));
      if (state() === before) {
        const text = (f: string): string | undefined => files.get(f)?.toString("utf8");
        return {
          bytes: (f) => files.get(f),
          text,
          json: <T>(f: string) => {
            try {
              return JSON.parse(text(f)!) as T;
            } catch {
              return undefined;
            }
          },
          has: (f) => there.has(f),
        };
      }
    } else if (!writing() && !existsSync(dir)) return undefined;
    if (left > 1) pause();
  }
  return undefined;
}

/** Read one snapshot directory. Returns null when it is not a valid snapshot — a malformed
 *  producer output must degrade to "no snapshot", never to a half-read one. */
export function readSnapshot(dir: string): Snapshot | null {
  const held = readGeneration(dir, ["meta.json", "dom.html", ...SIGNAL_FILES]);
  if (!held) return null;
  const rawMeta = held.json<unknown>("meta.json");
  if (rawMeta === undefined) return null;
  const v = validateSnapshotMeta(rawMeta);
  if (!v.ok || !v.meta) return null;
  const dom = held.text("dom.html");
  if (dom === undefined) return null;
  const styles = held.json<StyleDigest>("styles.json");
  const boxes = held.json<BoxDigest>("boxes.json");
  const axtree = held.json<AxNode>("axtree.json");
  const sr = asSr(held.json("sr.json"));
  const media = asMedia(held.json("media.json"));
  const css = held.json<CssDigest>("css.json");
  // `writeSnapshot` writes these two and `attachSignals` reads them off disk, but this reader
  // used to drop them — so a round-trip through `readSnapshot` silently lost the measurement
  // half of the artefact, and any consumer holding a `Snapshot` (rather than a `Doc`) saw a
  // page that had never been probed. Read what we write.
  const probes = held.json<SnapshotProbes>("probes.json");
  const axe = held.json<NonNullable<RenderSignals["axe"]>>("axe.json");
  const scripts = asScriptsDigest(held.json("scripts.json"));
  return {
    meta: v.meta,
    dom,
    ...(styles ? { styles } : {}),
    ...(boxes ? { boxes } : {}),
    ...(axtree ? { axtree } : {}),
    ...(sr ? { sr } : {}),
    ...(media ? { media } : {}),
    ...(css ? { css } : {}),
    ...(probes ? { probes } : {}),
    ...(axe ? { axe } : {}),
    ...(scripts ? { scripts } : {}),
    ...(held.has("screen.png") ? { screenshot: "screen.png" } : {}),
    ...(held.has("screen-full.png") ? { screenshotFull: "screen-full.png" } : {}),
    ...(held.has("screen-320.png") ? { screenshot320: "screen-320.png" } : {}),
  };
}

/** The content of `sr.json`, or undefined when it is not a digest this engine understands. */
export function asSr(raw: unknown): SrDigest | undefined {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.entries)) return undefined;
  const entries = raw.entries.filter(
    (e): e is SrDigest["entries"][number] => isObj(e) && isStr(e.role) && isStr(e.name) && isStr(e.text) && Array.isArray(e.states),
  );
  return { v: 1, entries, ...(raw.truncated === true ? { truncated: true } : {}) };
}

/** The content of `media.json`, or undefined when it is not a digest this engine understands. */
export function asMedia(raw: unknown): MediaDigest | undefined {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.items)) return undefined;
  const items = raw.items.filter(
    (e): e is MediaDigest["items"][number] => isObj(e) && isStr(e.tag) && isStr(e.selector) && Array.isArray(e.tracks) && Array.isArray(e.companions),
  );
  const flash = isObj(raw.flash) && isStr(raw.flash.outcome) && isNum(raw.flash.frames) ? (raw.flash as unknown as MediaDigest["flash"]) : undefined;
  return { v: 1, items, ...(flash ? { flash } : {}), ...(isStr(raw.flashSkipped) ? { flashSkipped: raw.flashSkipped } : {}) };
}

// Field-by-field validators for the shapes `ScriptsDigest` declares. The digest arrives from a
// producer's output or off disk, so it is DATA, not code: anything with the wrong type is
// DROPPED — an entry out of a list, or the whole optional field — so a malformed digest
// degrades to less evidence and never crashes brief generation downstream (the behaviour
// subjects join on `events`/`kinds`/`values` and take `.length` on the timers arrays).
const isConsent = (x: unknown): x is ConsentState => (CONSENT_STATES as readonly unknown[]).includes(x);
const isStr = (x: unknown): x is string => typeof x === "string";
const isNum = (x: unknown): x is number => typeof x === "number";
const isBool = (x: unknown): x is boolean => typeof x === "boolean";
const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const isStrArr = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);
const isNumArr = (x: unknown): x is number[] => Array.isArray(x) && x.every(isNum);

/** The element join every behaviour entry carries — the same ordinals styles.json/boxes.json use. */
const isBehaviourEl = (e: Record<string, unknown>): boolean => isNum(e.i) && isStr(e.tag) && isStr(e.selector) && (e.html === undefined || isStr(e.html));

const LISTENER_OK = (l: unknown): boolean =>
  isObj(l) &&
  isBehaviourEl(l) &&
  isStrArr(l.events) &&
  isBool(l.native) &&
  isBool(l.flagged) &&
  isBool(l.mouseOnly) &&
  (l.role === undefined || isStr(l.role)) &&
  (l.tabindex === undefined || isStr(l.tabindex));
const DELEGATED_OK = (g: unknown): boolean => isObj(g) && isStr(g.target) && isStrArr(g.events);
const INLINE_OK = (e: unknown): boolean => isObj(e) && isBehaviourEl(e) && isStrArr(e.attrs);
const ARIA_MUTATION_OK = (m: unknown): boolean =>
  isObj(m) &&
  isBehaviourEl(m) &&
  isStr(m.attr) &&
  (m.from === null || isStr(m.from)) &&
  Array.isArray(m.values) &&
  m.values.every((v) => v === null || isStr(v)) &&
  isNum(m.count) &&
  (m.phase === "idle" || m.phase === "interaction" || m.phase === "both");
const SAID_OK = (m: unknown): boolean =>
  isObj(m) && isStr(m.text) && (m.progress === undefined || m.progress === true) && (m.phase === "idle" || m.phase === "interaction");
const LIVE_REGION_OK = (r: unknown): boolean =>
  isObj(r) &&
  (r.said === undefined || (Array.isArray(r.said) && r.said.every(SAID_OK))) &&
  isBehaviourEl(r) &&
  isBool(r.changed) &&
  (r.live === undefined || isStr(r.live)) &&
  (r.role === undefined || isStr(r.role)) &&
  (r.atomic === undefined || isStr(r.atomic));
const UPDATE_OK = (u: unknown): boolean => isObj(u) && isBehaviourEl(u) && isStrArr(u.kinds);
const MOTION_OK = (m: unknown): boolean => isObj(m) && isBehaviourEl(m) && isNum(m.changes) && isStrArr(m.kinds);
const ANIMATION_OK = (a: unknown): boolean =>
  isObj(a) && isBehaviourEl(a) && isStr(a.name) && (a.iterations === "infinite" || isNum(a.iterations)) && isNum(a.durationMs);
const RESOURCE_OK = (r: unknown): boolean =>
  isObj(r) &&
  (r.kind === "script" || r.kind === "stylesheet") &&
  (r.origin === "inline" || r.origin === "same-origin" || r.origin === "cross-origin") &&
  (r.url === undefined || isStr(r.url)) &&
  (r.size === undefined || isNum(r.size));
const TIMERS_OK = (t: unknown): boolean =>
  isObj(t) &&
  (t.source === "init" || t.source === "window" || t.source === "none") &&
  isNumArr(t.intervals) &&
  isNum(t.timeouts) &&
  isNumArr(t.longTimeouts) &&
  isNum(t.inlineSetInterval) &&
  isNum(t.inlineSetTimeout) &&
  (t.metaRefresh === undefined || isStr(t.metaRefresh));

/** What a read DROPPED, by field — kept on the digest as `invalid`, so a brief never reads a
 *  dropped entry as an entry that was never there. */
type Dropped = Record<string, number>;
const drop = (dropped: Dropped, field: string, n: number): void => {
  if (n > 0) dropped[field] = (dropped[field] ?? 0) + n;
};

/** An optional list field, verified entry by entry: absent stays absent, a non-array or its
 *  invalid entries are dropped — and counted in `dropped` (a non-array counts 1, the whole
 *  field). `T` is the declared list type. */
const listField = <T>(raw: unknown, ok: (e: unknown) => boolean, field: string, dropped: Dropped): T | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    drop(dropped, field, 1);
    return undefined;
  }
  const kept = raw.filter(ok);
  drop(dropped, field, raw.length - kept.length);
  return kept as T;
};

/** A `Record<string, number>` (caps, truncated, invalid) with its non-numeric entries dropped —
 *  and counted in `dropped` under `field`. */
const countsOf = (raw: unknown, field: string, dropped: Dropped): Record<string, number> => {
  if (!isObj(raw)) {
    if (raw !== undefined) drop(dropped, field, 1);
    return {};
  }
  const entries = Object.entries(raw);
  const kept = entries.filter(([, v]) => isNum(v));
  drop(dropped, field, entries.length - kept.length);
  return Object.fromEntries(kept) as Record<string, number>;
};

/** A behaviour digest read from `scripts.json` or handed over by a producer (`snapshot write` reads it
 *  off stdin), or undefined when this engine does not understand it: the shape is verified FIELD BY FIELD against `ScriptsDigest`, and an unknown `v` or
 *  `collected` still refuses the whole digest — but within a known version, a wrong-typed list,
 *  entry or timers field is dropped, never propagated to a consumer that would crash on it.
 *  What was dropped is recorded in `invalid` (merged with the `invalid` an earlier read wrote),
 *  so a brief says that what is missing could not be read, never that it was not there. */
export function asScriptsDigest(input: unknown): ScriptsDigest | undefined {
  if (!isObj(input)) return undefined;
  const raw = input;
  if (typeof raw.v !== "number" || raw.v < 1 || raw.v > SCRIPTS_VERSION) return undefined;
  if (raw.collected !== "cdp" && raw.collected !== "dom" && raw.collected !== "none") return undefined;
  const dropped: Dropped = {};
  // An earlier read's record of what it dropped survives the round trip through disk.
  for (const [k, n] of Object.entries(countsOf(raw.invalid, "invalid", dropped))) drop(dropped, k, n);
  const out: ScriptsDigest = { v: raw.v, collected: raw.collected, caps: countsOf(raw.caps, "caps", dropped) };
  if (isStr(raw.why)) out.why = raw.why;
  else if (raw.why !== undefined) drop(dropped, "why", 1);
  if (isNum(raw.windowMs)) out.windowMs = raw.windowMs;
  else if (raw.windowMs !== undefined) drop(dropped, "windowMs", 1);
  if (isNum(raw.idleMs)) out.idleMs = raw.idleMs;
  else if (raw.idleMs !== undefined) drop(dropped, "idleMs", 1);
  const listeners = listField<NonNullable<ScriptsDigest["listeners"]>>(raw.listeners, LISTENER_OK, "listeners", dropped);
  const delegated = listField<NonNullable<ScriptsDigest["delegated"]>>(raw.delegated, DELEGATED_OK, "delegated", dropped);
  const inline = listField<NonNullable<ScriptsDigest["inline"]>>(raw.inline, INLINE_OK, "inline", dropped);
  const ariaMutations = listField<NonNullable<ScriptsDigest["ariaMutations"]>>(raw.ariaMutations, ARIA_MUTATION_OK, "ariaMutations", dropped);
  const liveRegions = listField<NonNullable<ScriptsDigest["liveRegions"]>>(raw.liveRegions, LIVE_REGION_OK, "liveRegions", dropped);
  const updates = listField<NonNullable<ScriptsDigest["updates"]>>(raw.updates, UPDATE_OK, "updates", dropped);
  const motion = listField<NonNullable<ScriptsDigest["motion"]>>(raw.motion, MOTION_OK, "motion", dropped);
  const animations = listField<NonNullable<ScriptsDigest["animations"]>>(raw.animations, ANIMATION_OK, "animations", dropped);
  const resources = listField<NonNullable<ScriptsDigest["resources"]>>(raw.resources, RESOURCE_OK, "resources", dropped);
  const truncated = countsOf(raw.truncated, "truncated", dropped);
  // The timers fields are read together (`.length` on the arrays beside the counters), so a
  // half-valid timers object would be read as "no timers" — a statement of evidence, not the
  // absence of one. It is dropped WHOLESALE when any field is missing or of the wrong type, and
  // recorded as dropped, so the brief says « unreadable », never « none ».
  const timersOk = TIMERS_OK(raw.timers);
  if (raw.timers !== undefined && !timersOk) drop(dropped, "timers", 1);
  return {
    ...out,
    ...(listeners ? { listeners } : {}),
    ...(delegated ? { delegated } : {}),
    ...(inline ? { inline } : {}),
    ...(ariaMutations ? { ariaMutations } : {}),
    ...(liveRegions ? { liveRegions } : {}),
    ...(updates ? { updates } : {}),
    ...(motion ? { motion } : {}),
    ...(animations ? { animations } : {}),
    ...(resources ? { resources } : {}),
    ...(timersOk ? { timers: raw.timers as NonNullable<ScriptsDigest["timers"]> } : {}),
    // The truncated counts are evidence-bearing only when non-empty; an all-invalid or
    // non-object `truncated` says nothing was capped — and is itself recorded in `invalid`.
    ...(Object.keys(truncated).length ? { truncated } : {}),
    ...(Object.keys(dropped).length ? { invalid: Object.fromEntries(Object.entries(dropped).sort(([a], [b]) => a.localeCompare(b))) } : {}),
  };
}

/** The screenshot a READER of the report should see for a page: the whole page when the
 *  producer took it, the viewport otherwise; undefined when there is none. */
export function pageScreenshot(pagesDir: string, id: string): string | undefined {
  for (const f of ["screen-full.png", "screen.png"]) {
    const p = join(pagesDir, id, f);
    if (existsSync(p)) return p;
  }
  return undefined;
}

/** Every snapshot under `<root>/.ultra11y/pages`, id-sorted. Unreadable ones are skipped
 *  (never fatal) — a single broken producer run must not blind the whole report. */
export function readSnapshots(root: string): Snapshot[] {
  const base = join(root, PAGES_DIR);
  let dirs: string[];
  try {
    dirs = readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
  const out: Snapshot[] = [];
  for (const d of dirs.sort()) {
    const s = readSnapshot(join(base, d));
    if (s) out.push(s);
  }
  return out;
}

// ---- the join, verified -----------------------------------------------------------------

/** Index a style digest by document-order ordinal against the snapshot's own DOM, VERIFYING
 *  each entry's tag. Returns null when anything is out of step — a digest collected from a
 *  different DOM than the one serialized must be refused wholesale, because a silently
 *  shifted index would attribute one element's colour to another and manufacture a
 *  non-conformity out of nothing. */
export function alignedStyles(dom: string, styles: StyleDigest): Map<number, StyleEntry> | null {
  const doc = parseHtml(dom, "snapshot");
  const out = new Map<number, StyleEntry>();
  for (const e of styles.entries) {
    const el = doc.elements[e.i];
    if (!el || el.tag !== e.tag) return null;
    out.set(e.i, e);
  }
  return out;
}

/** Same verified join for bounding boxes.
 *
 *  `doc` is optional and purely an economy: a caller that has already parsed this very `dom`
 *  passes it rather than paying for a second parse of a whole page (src/evidence.ts needs the
 *  same tree to map source offsets to ordinals). The join itself has ONE definition either
 *  way — that is the point of this function, and of `align` beside it. */
export function alignedBoxes(dom: string, boxes: BoxDigest, doc?: Doc): Map<number, BoxEntry> | null {
  const parsed = doc ?? parseHtml(dom, "snapshot");
  const out = new Map<number, BoxEntry>();
  for (const e of boxes.entries) {
    const el = parsed.elements[e.i];
    if (!el || el.tag !== e.tag) return null;
    out.set(e.i, e);
  }
  return out;
}

// ---- the browser-side collector ----------------------------------------------------------

// Lives in its own LEAF module (src/collector.ts) so the published test-runner plugins can
// import it without dragging the parser — and therefore the whole engine — into a browser
// bundle. Re-exported here because this is where every reader looks for it.
export {
  COLLECTED_CSS,
  COLLECT_MAX_ELEMENTS,
  COLLECT_SNAPSHOT,
  FULL_SCREENSHOT_MAX_HEIGHT,
  LOADING_STATE,
  LOADING_TIMEOUT_MS,
  waitForDomSettled,
  waitForLoaded,
} from "./collector.js";

// ---- attaching signals to a parsed Doc ---------------------------------------------------

/** Is this file a page snapshot's serialized DOM? */
export function isSnapshotDom(file: string): boolean {
  const posix = file.split("\\").join("/");
  return posix.endsWith("/dom.html") && posix.includes(`${PAGES_DIR}/`);
}

/** The page id a snapshot's `dom.html` path carries, or undefined when the path is not one.
 *
 *  THE PATH IS PROVENANCE. `writeSnapshot` puts the page id in the directory name and repeats it
 *  in the DOM's capture comment; the comment is what normally carries identity into
 *  `Finding.page`. But the comment is only written by THIS engine — the on-disk layout is a
 *  published contract (skills/ultra11y/references/pages.md), so a producer may write `meta.json`
 *  and a raw `dom.html` and never emit it — and a finding re-read from a committed audit.json has
 *  no comment to consult at all, only the file path it was raised on. Recovering the id from the
 *  path is therefore the one route that works in both cases.
 *
 *  Everything here is deliberately strict, because the id it returns becomes a page attribution:
 *  the segment pair comes from PAGES_DIR rather than from literals (one definition, no drift), the
 *  LAST occurrence wins (a repo may itself live under a path containing `.ultra11y/pages`), and
 *  the candidate must satisfy the same `ID_RE` a producer's meta.json is held to — so a stray
 *  directory can never invent a page. Callers must still check the id is in scope before
 *  attributing: see honesty rule 1 in src/pages.ts. */
export function snapshotPageId(file: string | undefined): string | undefined {
  if (!file) return undefined;
  const segs = file.split("\\").join("/").split("/");
  const marker = PAGES_DIR.split("/"); // [".ultra11y", "pages"] — never spelled out here
  // Layout is fixed: …/<marker…>/<id>/dom.html, so the tail is the only place to look.
  if (segs.length < marker.length + 2) return undefined;
  if (segs[segs.length - 1] !== "dom.html") return undefined;
  const idAt = segs.length - 2;
  for (let i = 0; i < marker.length; i++) if (segs[idAt - marker.length + i] !== marker[i]) return undefined;
  const id = segs[idAt];
  return id !== undefined && ID_RE.test(id) ? id : undefined;
}

/** Verify a digest's entries against a parsed document by document-order ordinal, returning
 *  the index or null. Shared by styles and boxes: the entry repeats its tag, so a digest
 *  collected from a DIFFERENT DOM than the one serialized is caught and refused WHOLESALE.
 *  Refusing everything is the point — a silently shifted index would attribute one element's
 *  colour to another and manufacture a non-conformity out of nothing. */
export function align<T extends { i: number; tag: string }>(doc: Doc, entries: T[]): Map<number, T> | null {
  const out = new Map<number, T>();
  for (const e of entries) {
    const el = doc.elements[e.i];
    if (!el || el.tag !== e.tag) return null;
    out.set(e.i, e);
  }
  return out;
}

/** Load and verify the signals sitting beside a snapshot's `dom.html`, and attach them to the
 *  Doc. A no-op for any other file, and for a snapshot whose signals do not verify — in which
 *  case the rendered rules simply do not fire and their criteria stay `manual`, which is the
 *  honest outcome (never a guess, never a silent conformity).
 *
 *  False when the DOM on disk is no longer the one this Doc was parsed from: what was measured beside it
 *  is about another collection, and nothing is attached. `withSignals` reads the page again. */
export function attachSignals(doc: Doc): boolean {
  if (!isSnapshotDom(doc.file)) return true;
  const dir = dirname(doc.file);
  const held = readGeneration(dir, ["meta.json", "dom.html", MANIFEST_FILE, ...SIGNAL_FILES]);
  if (!held || held.text("dom.html") !== doc.source) return false;
  const styles = held.json<StyleDigest>("styles.json");
  const boxes = held.json<BoxDigest>("boxes.json");
  const axtree = held.json<AxNode>("axtree.json");
  const sr = asSr(held.json("sr.json"));
  const media = asMedia(held.json("media.json"));
  const css = held.json<CssDigest>("css.json");
  const meta = held.json<{ doctype?: string; url?: unknown; loading?: unknown; modals?: unknown; consent?: unknown; journey?: unknown; auth?: unknown }>(
    "meta.json",
  );
  const step = meta?.journey as Partial<NonNullable<RenderSignals["journey"]>> | undefined;
  const loading = Array.isArray(meta?.loading) ? meta.loading.filter((m): m is string => typeof m === "string") : [];
  const probes = held.json<SnapshotProbes>("probes.json");
  const axe = held.json<NonNullable<RenderSignals["axe"]>>("axe.json");
  const scripts = asScriptsDigest(held.json("scripts.json"));
  // Opened later, and only when a rule needs its pixels: its hash says whether it is still this one.
  const shotHash = held.json<Partial<SnapshotManifest>>(MANIFEST_FILE)?.artefacts?.["screen.png"]?.sha256;

  const alignedStyleMap = styles ? align(doc, styles.entries) : null;
  const alignedBoxMap = boxes ? align(doc, boxes.entries) : null;
  const truncated = Boolean(styles?.truncated || boxes?.truncated);

  const signals: RenderSignals = {
    ...(alignedStyleMap ? { styles: alignedStyleMap } : {}),
    ...(alignedBoxMap ? { boxes: alignedBoxMap } : {}),
    ...(axtree ? { axtree } : {}),
    // Not element-indexed, so it needs no alignment — it is a property of the stylesheet.
    ...(css ? { css } : {}),
    ...(held.has("screen.png") ? { screenshot: join(dir, "screen.png"), ...(shotHash ? { screenshotSha256: shotHash } : {}) } : {}),
    ...(meta?.doctype !== undefined ? { doctype: meta.doctype } : {}),
    ...(typeof meta?.url === "string" ? { url: meta.url } : {}),
    ...(Array.isArray(meta?.modals) ? { modals: meta.modals as number[] } : {}),
    ...(isConsent(meta?.consent) ? { consent: meta.consent } : {}),
    ...(typeof step?.name === "string" && typeof step.step === "number"
      ? { journey: { name: step.name, step: step.step, ...(typeof step.action === "string" ? { action: step.action } : {}) } }
      : {}),
    ...(typeof meta?.auth === "boolean" ? { auth: meta.auth } : {}),
    ...(probes ? { probes } : {}),
    ...(axe ? { axe } : {}),
    // Not aligned wholesale like the styles: its reader verifies each entry's tag against the
    // DOM, because an element the page created during the window legitimately has no ordinal.
    ...(scripts ? { scripts } : {}),
    // Element-indexed by ordinal + tag like the scripts digest, and verified per entry by its
    // reader (src/adjudicate-subjects.ts) for the same reason.
    ...(sr ? { sr } : {}),
    ...(media ? { media } : {}),
    ...(truncated ? { truncated } : {}),
    ...(loading.length ? { capturedLoading: loading } : {}),
  };
  if (Object.keys(signals).length) doc.signals = signals;
  return true;
}

/** A page with the signals of its own DOM. Collected again since that DOM was read, it is read again
 *  (`reread`), DOM included. Undefined when it would not hold still: to be reported as unread. */
export function withSignals(doc: Doc, reread: () => Doc): Doc | undefined {
  let held = doc;
  for (let left = READ_TRIES; ; left--) {
    if (attachSignals(held)) return held;
    if (left <= 0) return undefined;
    try {
      held = reread();
    } catch {
      pause(); // between the two renames, or gone
    }
  }
}
