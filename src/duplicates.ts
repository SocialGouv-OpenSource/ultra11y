// TWO CAPTURES OF ONE PAGE ARE ONE PAGE (#286).
//
// A page given twice (a saved file beside its `.ultra11y/pages` snapshot, two producers writing one
// URL under two ids) had every defect counted twice, part of it on no page. This module says which
// inputs are the same page in the same state, which one is read, and what it could not settle.
//
// IDENTITY IS DECLARED, NEVER GUESSED. It comes from the address a capture records, the sample
// entry that declares it, the page its provenance names, or identical bytes. A same title is a
// reason to TELL the reader, never a reason to merge. Nor is a same address enough between two
// snapshots: a state (an opened dialog, a funnel step) shares its page's URL, and a producer
// names it by another id. Two snapshots are one state only when both ids name the page itself,
// and nothing recorded (viewport, session, consent, journey) tells them apart.
//
// WHICH ONE IS READ: the more complete collection (src/collection.ts), then the more recent one,
// then the one the sample declares, then the first path. A saved file holds no measure, so a
// snapshot always goes before it, unless that snapshot's own DOM cannot be relied on: then both
// are read.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { captureStanding } from "./collection.js";
import { loadConfig } from "./config.js";
import { parseCaptureProvenance } from "./capture.js";
import { PAGES_DIR, type SnapshotMeta, namesPage, snapshotPageId, validateSnapshotMeta } from "./snapshot.js";
import type { AuditResult, DuplicateScope, Lang, PageScope, SamplePage, UnprovenInputs } from "./types.js";
import { readText } from "./util.js";

const HTTP = /^https?:\/\//i;

/** One address, spelled one way: a URL without an empty fragment, a local file by its full path. */
function addressOf(url: string, root: string): string {
  try {
    if (HTTP.test(url)) return new URL(url).href.replace(/#$/, "");
    if (url.startsWith("file:")) return fileURLToPath(url);
  } catch {
    return url;
  }
  return resolve(root, url);
}

/** The address a browser wrote in a page it saved: « Save as » (`saved from url=`) or SingleFile. */
function savedFrom(source: string): string | undefined {
  const head = source.slice(0, 4096);
  const m = /<!--\s*saved from url=\(\d+\)(\S+)\s*-->/i.exec(head) ?? /<!--\s*Page saved with SingleFile\s+url:\s*(\S+)/i.exec(head);
  return m && HTTP.test(m[1]!) ? m[1] : undefined;
}

const plain = (s: string): string => s.replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();

function titleOf(source: string): string | undefined {
  return plain(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(source)?.[1] ?? "") || undefined;
}

/** What the page claims as its canonical address: a hint only, two pages may claim the same. */
function canonicalOf(source: string): string | undefined {
  const tag = (source.match(/<link\b[^>]*>/gi) ?? []).find((t) => /\brel\s*=\s*["']?canonical\b/i.test(t));
  const href = tag && /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
  return href && HTTP.test(href) ? addressOf(plain(href), ".") : undefined;
}

function samplePagesOf(root: string): SamplePage[] {
  try {
    const pages = loadConfig(root)?.sample?.pages;
    return Array.isArray(pages) ? pages : [];
  } catch {
    return []; // an unreadable config is `sample check`'s to report
  }
}

interface Input {
  file: string;
  hash: string;
  title?: string;
  canonical?: string;
  /** Where the page was captured from. Absent: nothing says. */
  address?: string;
}
interface Snap extends Input {
  root: string;
  id: string;
  meta?: SnapshotMeta;
  /** The sample declares this very id at this address. */
  declared: boolean;
  /** Its id names the page itself, not a state a producer called by a name of its own. */
  main: boolean;
}

type Relation = "same" | "distinct" | "unknown";

function relation(a: Snap, b: Snap): Relation {
  if (a.declared && b.declared) return "distinct"; // two entries of the sample, whatever they share
  const [x, y] = [a.meta, b.meta];
  // A layout depends on the height as it does on the width. Said on one side only, it proves nothing.
  const sizes = (["width", "height"] as const).map((k) => [x?.viewport?.[k], y?.viewport?.[k]]);
  const unsaid =
    sizes.some(([m, n]) => (m === undefined) !== (n === undefined)) ||
    (x?.auth === true && y?.auth === undefined) ||
    (y?.auth === true && x?.auth === undefined);
  if (sizes.some(([m, n]) => m !== undefined && n !== undefined && m !== n)) return "distinct";
  if (x?.auth !== undefined && y?.auth !== undefined && x.auth !== y.auth) return "distinct";
  if ((x?.consent === "accepted") !== (y?.consent === "accepted")) return "distinct";
  if (unsaid) return "unknown";
  return (a.main && b.main) || a.hash === b.hash ? "same" : "unknown";
}

const groupBy = <T>(list: T[], key: (x: T) => string | undefined): T[][] => {
  const by = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    if (k !== undefined) by.set(k, [...(by.get(k) ?? []), x]);
  }
  return [...by.values()];
};

/** Which of these files are captures of a page another one already captured, and which may be.
 *  Undefined when there is nothing to say. Reads the disk, and no browser or model. */
export function pairCaptures(files: string[], hash = (s: string): string => createHash("sha1").update(s).digest("hex")): DuplicateScope | undefined {
  const spelled = new Map<string, string>(); // one file named by two paths is one input
  for (const f of files) if ((snapshotPageId(f) !== undefined || /\.x?html?$/i.test(f)) && !spelled.has(resolve(f))) spelled.set(resolve(f), f);
  const pages = [...spelled.values()];
  if (pages.length < 2) return undefined;
  const samples = new Map<string, SamplePage[]>();
  const sampleOf = (root: string): SamplePage[] => {
    const known = samples.get(root);
    if (known) return known;
    const list = samplePagesOf(root);
    samples.set(root, list);
    return list;
  };

  const snaps: Snap[] = [];
  const saved: (Input & { page?: string })[] = [];
  const bytes = new Set<string>();
  for (const file of pages) {
    let source: string;
    try {
      source = readText(file);
    } catch {
      continue;
    }
    const prov = parseCaptureProvenance(source);
    const id = snapshotPageId(file);
    const input: Input = { file, hash: hash(source), title: titleOf(source), canonical: canonicalOf(source) };
    if (id === undefined) {
      if (prov && !prov.page && !prov.url) continue; // a component's render is no page
      if (bytes.has(input.hash)) continue; // the same bytes again: the content dedup names it
      bytes.add(input.hash);
      const url = prov?.url ?? savedFrom(source);
      saved.push({ ...input, ...(url ? { address: addressOf(url, ".") } : {}), ...(prov?.page ? { page: prov.page } : {}) });
      continue;
    }
    const dir = resolve(file, "..");
    const root = resolve(dir, ...PAGES_DIR.split("/").map(() => ".."), "..");
    let meta: SnapshotMeta | undefined;
    try {
      if (existsSync(join(dir, "meta.json"))) meta = validateSnapshotMeta(JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"))).meta;
    } catch {
      /* unreadable: src/collection.ts says so */
    }
    const url = meta?.url ?? prov?.url;
    const address = url && addressOf(url, root);
    const declared = !!address && sampleOf(root).some((p) => p?.id === id && typeof p.url === "string" && addressOf(p.url, root) === address);
    snaps.push({ ...input, root, id, meta, declared, main: declared || (!!address && namesPage(id, url!)), ...(address ? { address } : {}) });
  }

  const out: DuplicateScope = { setAside: [], unproven: [] };
  const gone = new Set<string>();
  const unproven = (cause: UnprovenInputs["cause"], list: string[], address?: string): void => {
    const group = [...new Set(list)].sort();
    if (group.length > 1 && !out.unproven.some((u) => group.every((f) => u.files.includes(f))))
      out.unproven.push({ cause, files: group, ...(address ? { address } : {}) });
  };
  const standings = new Map<string, ReturnType<typeof captureStanding>>();
  const standing = (s: Snap) => {
    const known = standings.get(s.file) ?? captureStanding(s.root, s.id);
    standings.set(s.file, known);
    return known;
  };
  const RULES: [DuplicateScope["setAside"][number]["why"], (a: Snap, b: Snap) => number][] = [
    ["less-complete", (a, b) => standing(b).rank - standing(a).rank || standing(b).held - standing(a).held],
    ["older", (a, b) => (Date.parse(b.meta?.capturedAt ?? "") || 0) - (Date.parse(a.meta?.capturedAt ?? "") || 0)],
    ["undeclared", (a, b) => Number(b.declared) - Number(a.declared)],
    ["path-order", (a, b) => (a.file < b.file ? -1 : 1)],
  ];
  const deciding = (a: Snap, b: Snap) => RULES.find(([, by]) => by(a, b) !== 0)!;

  // SNAPSHOTS AT ONE ADDRESS. A state a journey recorded is evidence of its own, whatever its URL.
  const atRest = snaps.filter((s) => s.address && !s.meta?.journey);
  for (const group of groupBy(atRest, (s) => `${s.root}\0${s.address}`)) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => deciding(a, b)[1](a, b));
    const read: Snap[] = [];
    // Two entries of the sample at one address: nothing says which of them a third capture is.
    const apart = group.filter((s) => s.declared).length > 1;
    for (const s of ranked) {
      const twin = apart ? undefined : read.find((k) => relation(k, s) === "same");
      if (!twin) {
        read.push(s);
        continue;
      }
      gone.add(s.file);
      out.setAside.push({ file: s.file, kept: twin.file, by: "url", why: deciding(twin, s)[0], address: s.address! });
    }
    unproven(
      "state",
      read.filter((s) => read.some((k) => k !== s && relation(k, s) !== "distinct")).map((s) => s.file),
      group[0]!.address,
    );
  }
  const readNow = (s: Snap): string => {
    const aside = out.setAside.find((d) => d.file === s.file);
    return aside ? aside.kept : s.file;
  };

  // SAVED FILES, each against the snapshots of the page it declares.
  const origins = new Map<string, number>();
  for (const s of saved) if (s.address) origins.set(s.address, (origins.get(s.address) ?? 0) + 1);
  for (const s of saved) {
    const own = resolve(s.file);
    const asideFor = (target: Snap, by: "url" | "sample" | "page" | "content", address = target.address): void => {
      // A capture cut short, still loading or edited since is not the page as it was saved.
      if (by !== "content" && !standing(target).sound) {
        unproven("state", [s.file, readNow(target)], address);
        return;
      }
      gone.add(s.file);
      out.setAside.push({ file: s.file, kept: readNow(target), by, why: by === "content" ? "identical" : "saved-file", ...(address ? { address } : {}) });
    };
    const twin = snaps.find((k) => k.hash === s.hash);
    if (twin) {
      asideFor(twin, "content");
      continue;
    }
    // A copy of one capture says which capture it is a copy of.
    const named = s.page ? snaps.filter((k) => k.id === s.page && (!s.address || !k.address || k.address === s.address)) : [];
    if (named.length === 1) {
      asideFor(named[0]!, "page");
      continue;
    }
    const entry = [...new Set([resolve("."), ...snaps.map((k) => k.root)])]
      .flatMap((r) => sampleOf(r).filter((p) => typeof p?.url === "string" && !HTTP.test(p.url) && addressOf(p.url, r) === own))
      .at(0);
    const entered = entry ? atRest.filter((k) => k.id === entry.id) : [];
    if (entered.length === 1) {
      asideFor(entered[0]!, "sample");
      continue;
    }
    const at = snaps.filter((k) => k.address !== undefined && (k.address === s.address || k.address === own));
    // A state of the page is at its address too: alone there, it still is not what was saved.
    const mains = at.filter((k) => k.main && !k.meta?.journey && !gone.has(k.file));
    // Several files saved from one address, or one a producer named otherwise: which state is which?
    const single = !s.address || origins.get(s.address) === 1;
    const apart = mains.filter((k) => k.declared).length > 1;
    const target = !single || apart || (s.page && !namesPage(s.page, s.address ?? "")) ? undefined : mains[0];
    if (target) asideFor(target, "url");
    else {
      const others = saved.filter((k) => s.address && k.address === s.address);
      unproven("state", [s.file, ...others.map((k) => k.file), ...at.filter((k) => !gone.has(k.file)).map((k) => k.file)], s.address ?? own);
    }
  }

  // NO ADDRESS TO COMPARE: said when something else suggests one page, and never acted on.
  const left: Input[] = [...saved, ...snaps].filter((x) => !gone.has(x.file));
  const open = (g: Input[]): boolean => g.length > 1 && g.some((x) => !x.address);
  for (const g of groupBy(left, (x) => x.title))
    if (open(g))
      unproven(
        "address",
        g.map((x) => x.file),
      );
  for (const g of groupBy(left, (x) => x.address ?? x.canonical))
    if (open(g))
      unproven(
        "address",
        g.map((x) => x.file),
        g[0]!.address ?? g[0]!.canonical,
      );
  return out.setAside.length || out.unproven.length ? out : undefined;
}

/** The inputs an audit set aside as another capture of a page it read. Identical files are left
 *  out: they were always skipped by content, and whoever cites one cites the same bytes. */
export function setAsideFiles(audit: AuditResult): Set<string> {
  return new Set((audit.scope.duplicates?.setAside ?? []).filter((d) => d.by !== "content").map((d) => d.file));
}

/** The page scopes found under `root` without the captures set aside, which are no page. Where several
 *  share one URL, the ones the sample declares say so: each is a page, the others a capture of one. */
export function pagesKept(audit: AuditResult, scopes: PageScope[], root: string): PageScope[] {
  const gone = new Set([...setAsideFiles(audit)].map((f) => resolve(f)));
  const kept = scopes.filter((p) => !gone.has(resolve(root, PAGES_DIR, p.id, "dom.html")));
  const declared = new Set(samplePagesOf(root).map((p) => p?.id));
  return kept.map((p) => (declared.has(p.id) && kept.some((o) => o !== p && o.url === p.url) ? { ...p, declared: true as const } : p));
}

/** After a merge: what each half read once, the two together may have read twice. The findings of
 *  one half cannot be taken back out of the other's verdicts, so it is said, with the way out. */
export function reportMergedCaptures(audit: AuditResult, files: string[]): void {
  const known = setAsideFiles(audit);
  const twice = (pairCaptures(files)?.setAside ?? []).filter((d) => d.by !== "content" && !known.has(d.file));
  if (!twice.length) return;
  const scope = audit.scope.duplicates ?? { setAside: [], unproven: [] };
  const found = twice.map((d): UnprovenInputs => ({ cause: "merged", files: [d.file, d.kept].sort(), ...(d.address ? { address: d.address } : {}) }));
  const same = (a: UnprovenInputs, b: UnprovenInputs): boolean => a.files.join("\0") === b.files.join("\0");
  audit.scope.duplicates = { ...scope, unproven: [...scope.unproven.filter((u) => !found.some((f) => same(u, f))), ...found] };
}

// ---- in words -----------------------------------------------------------------------------------

const L = {
  fr: {
    title: "Entrées en double",
    intro:
      "Une page donnée deux fois n'est comptée qu'une fois. Une entrée n'est écartée que si l'adresse, l'échantillon, la provenance ou un contenu identique prouve qu'il s'agit de la même page dans le même état ; une simple ressemblance est signalée, jamais fusionnée.",
    aside: "écartée, lue à la place",
    by: { url: "même adresse", sample: "même page de l'échantillon", page: "copie de cette capture", content: "contenu identique" },
    why: {
      "less-complete": "collecte moins complète",
      older: "capture plus ancienne",
      undeclared: "non déclarée dans l'échantillon",
      "path-order": "à égalité, premier chemin retenu",
      "saved-file": "un fichier enregistré ne porte aucune mesure",
      identical: "",
    },
    cause: {
      state: "même adresse, mais rien ne prouve qu'il s'agit du même état : toutes sont lues, un même défaut peut être compté plusieurs fois",
      address:
        "peut-être la même page (même titre ou adresse canonique), mais au moins une entrée ne déclare aucune adresse : toutes sont lues, un même défaut peut être compté plusieurs fois",
      merged: "même page lue par deux exécutions fusionnées, donc comptée deux fois : relancez `audit` sur l'ensemble pour n'en garder qu'une",
    },
    more: (n: number) => `et ${n} autre(s), dans le JSON (\`scope.duplicates\`)`,
    sep: " ; ",
    colon: " : ",
  },
  en: {
    title: "Duplicate inputs",
    intro:
      "A page given twice is counted once. An input is set aside only when the address, the sample, the provenance or identical content proves it is the same page in the same state; a mere resemblance is reported, never merged.",
    aside: "set aside, read instead",
    by: { url: "same address", sample: "same page of the sample", page: "a copy of that capture", content: "identical content" },
    why: {
      "less-complete": "less complete collection",
      older: "older capture",
      undeclared: "not declared in the sample",
      "path-order": "a tie, the first path is kept",
      "saved-file": "a saved file carries no measure",
      identical: "",
    },
    cause: {
      state: "same address, but nothing proves they are the same state: all are read, one defect may be counted several times",
      address:
        "perhaps the same page (same title or canonical address), but at least one input declares no address: all are read, one defect may be counted several times",
      merged: "one page read by two merged runs, hence counted twice: run `audit` again over the whole scope to keep one",
    },
    more: (n: number) => `and ${n} more, in the JSON (\`scope.duplicates\`)`,
    sep: "; ",
    colon: ": ",
  },
};

/** What the report says of the duplicate inputs: one line each, capped. Undefined: nothing to say. */
export function duplicatesModel(audit: AuditResult, lang: Lang, max = 20): { title: string; intro: string; lines: string[] } | undefined {
  const d = audit.scope.duplicates;
  if (!d || (!d.setAside.length && !d.unproven.length)) return undefined;
  const s = L[lang];
  const named = (files: string[]): string => {
    const shown = files.slice(0, 8).map((f) => `\`${f}\``);
    return `${shown.join(", ")}${files.length > shown.length ? `, … (+${files.length - shown.length})` : ""}`;
  };
  const cap = (lines: string[]): string[] => (lines.length > max ? [...lines.slice(0, max), s.more(lines.length - max)] : lines);
  const aside = d.setAside.map((x) => {
    const reasons = [s.by[x.by], s.why[x.why]].filter(Boolean).join(s.sep);
    return `\`${x.file}\` — ${s.aside}${s.colon}\`${x.kept}\` (${reasons})`;
  });
  const unproven = d.unproven.map((x) => `${named(x.files)} — ${s.cause[x.cause]}`);
  return { title: s.title, intro: s.intro, lines: [...cap(aside), ...cap(unproven)] };
}
