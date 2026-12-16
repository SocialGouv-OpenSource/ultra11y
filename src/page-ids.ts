// WHICH DIRECTORY A PAGE IS RECORDED UNDER, when two pages would have the same one.
//
// A page is named after the PATH of its address (src/snapshot.ts pageIdFor): the name a reader
// recognises, and not always a name of its own. `/list?page=1` and `/list?page=2`, `/a-b` and
// `/a/b`, the home pages of two sites: one name each time, and the second capture took the place
// of the first without a word. The first page recorded keeps the plain name; another
// page gets that name plus a short hash of its own address, the same at every scan.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadConfig } from "./config.js";
import { pageAddress, routeOf } from "./same-page.js";
import { pageIdFor, snapshotDir, type SnapshotMeta, validateSnapshotMeta } from "./snapshot.js";

const HTTP = /^https?:\/\//i;
const LOOPBACK = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/i;
const short = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 8);

/** Two URLs that differ by a fragment only one of them has. It may be a place in the page, or a view the
 *  other does not say it shows: they are one page only where no other page could be meant. */
export function differByFragment(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const [[there, one], [here, other]] = [a.split(/#(.*)/s), b.split(/#(.*)/s)];
  return there === here && !(one && other);
}

/** Can these two be of one session? Said on one side only, signed in or out contradicts nothing. */
export const sessionsAgree = (a: boolean | undefined, b: boolean | undefined): boolean => a === undefined || b === undefined || a === b;

/** THE PAGE AN URL IS OF, among these: the one at that very URL, else at that address, else the one an
 *  unsaid fragment leaves possible. One address read signed in and signed out is two pages: only those
 *  `auth` agrees with are looked at, the ones that say the same first. Where several could be meant,
 *  none is. */
export function pageAt<T extends { url?: string; auth?: boolean }>(pages: readonly T[], url: string | undefined, auth?: boolean): T | undefined {
  if (!url) return undefined;
  const single = (found: T[]): T | undefined => {
    const same = found.filter((p) => p.auth === auth);
    const left = same.length ? same : found;
    return new Set(left.map((p) => `${p.url} ${p.auth}`)).size === 1 ? left[0] : undefined;
  };
  const address = pageAddress(url);
  const open = pages.filter((p) => p.url !== undefined && sessionsAgree(p.auth, auth));
  const found = [(p: T) => p.url === url, (p: T) => pageAddress(p.url!) === address, (p: T) => differByFragment(p.url, url)]
    .map((is) => open.filter(is))
    .find((l) => l.length);
  return found && single(found);
}

/** What makes a page another one: its route, and the site it is on. */
interface Address {
  route: string;
  site: string;
  /** A server of this machine: its port is given anew at every run, and says nothing of the site. */
  local: boolean;
}

function addressOf(url: string, root: string): Address {
  if (HTTP.test(url)) {
    try {
      const u = new URL(url);
      return { route: u.pathname.replace(/\/+$/, "") + u.search + routeOf(u.hash), site: u.host.replace(/^www\./, ""), local: LOOPBACK.test(u.hostname) };
    } catch {
      return { route: url, site: "", local: false };
    }
  }
  let file = url;
  try {
    if (url.startsWith("file:")) file = fileURLToPath(url);
  } catch {
    /* not one this machine can open: compared as it is written */
  }
  return { route: relative(root, resolve(root, file)).split("\\").join("/"), site: "file", local: false };
}

/** The same page, but for what a local server or another checkout of the repository changes. */
function alike(a: Address, b: Address, root: string): boolean {
  if (a.site === "file" && b.site === "file") {
    const [ours, theirs] = [a.route, b.route];
    return !ours.startsWith("../") && theirs.endsWith(`/${ours}`) && !existsSync(resolve(root, theirs));
  }
  return a.local && b.local && a.route === b.route;
}
const same = (a: Address, b: Address): boolean => a.route === b.route && a.site === b.site;

/** The address that says which page it is. A page may write another one over its own as it starts
 *  (`?page=2` gone from the bar): it is still the page that was asked for. Sent to another path,
 *  it is the page it was sent to. */
function identity(url: string, requested: string | undefined): string {
  if (!requested || !HTTP.test(requested) || !HTTP.test(url)) return url;
  const path = (u: string): string => u.replace(/[?#].*$/, "").replace(/\/+$/, "");
  return path(url) === path(requested) ? requested : url;
}

/** The address asked for, when it names the page better than the one it ended at. */
export function requestedPage(url: string, requested: string | undefined): string | undefined {
  const asked = identity(url, requested);
  return asked !== url && !same(addressOf(asked, "."), addressOf(url, ".")) ? asked : undefined;
}

export interface PageIds {
  /** The id of a page that nobody named: its own at every scan, and never another page's. */
  of(url: string, requested?: string): string;
  /** The same for a page about to be recorded, saying so when the id is not the plain one. */
  record(url: string, requested?: string): string;
  /** The id of a page the sample or a producer named: taken as it is. */
  named(id: string, url: string): string;
  /** The id of a state of a journey. */
  state(id: string, journey: string, step: number): string;
}

/** The ids of one run. `root`: where the captures are; absent, the run alone is looked at. */
export function pageIds(root?: string): PageIds {
  const base = root ?? ".";
  const here = resolve(base);
  const claims = new Map<string, Address | string>();
  const sample = new Map<string, Address>();
  if (root !== undefined)
    try {
      for (const p of loadConfig(base)?.sample?.pages ?? [])
        if (typeof p?.id === "string" && typeof p.url === "string") sample.set(p.id, addressOf(p.url, here));
    } catch {
      /* an unreadable config is `sample check`'s to report */
    }
  /** What is recorded under an id: undefined when there is nothing, or nothing that can be read. */
  const stored = (id: string): SnapshotMeta | undefined => {
    if (root === undefined) return undefined;
    try {
      return validateSnapshotMeta(JSON.parse(readFileSync(join(snapshotDir(root, id), "meta.json"), "utf8"))).meta;
    } catch {
      return undefined;
    }
  };
  const say = (id: string, taken: string, what: string): void => {
    if (id !== taken) console.error(`ultra11y: ${what} is recorded as "${id}": "${taken}" is the name of another page.`);
  };

  const ids: PageIds = {
    of(url, requested) {
      const mine = addressOf(identity(url, requested), here);
      const plain = pageIdFor(url);
      const site = mine.local ? "" : mine.site;
      const names = [...new Set([plain, `${plain}-${short(site + mine.route)}`, `${plain}-${short(`${mine.site} ${mine.route}`)}`])];
      /** 3: this page. 2: this page but for its port. 1: nobody's. 0: another page's. */
      const standing = (id: string): number => {
        const claim = claims.get(id);
        if (claim !== undefined) return typeof claim !== "string" && same(claim, mine) ? 3 : 0;
        const declared = sample.get(id);
        if (declared && !same(declared, mine) && !alike(mine, declared, here)) return 0;
        const meta = stored(id);
        if (!meta) return 1;
        if (meta.journey) return 0;
        const theirs = addressOf(meta.requested ?? meta.url, here);
        return same(theirs, mine) ? 3 : alike(mine, theirs, here) ? 2 : 0;
      };
      const ranked = names.map((id) => ({ id, at: standing(id) }));
      // The last one is the hash of the whole address: whatever holds it, it is this page's.
      const id = ([3, 2, 1].map((n) => ranked.find((r) => r.at === n)).find(Boolean) ?? ranked.at(-1)!).id;
      claims.set(id, mine);
      return id;
    },
    record(url, requested) {
      const id = ids.of(url, requested);
      const was = stored(id);
      const mine = addressOf(identity(url, requested), here);
      if (was && mine.local && addressOf(was.requested ?? was.url, here).site !== mine.site)
        console.error(`ultra11y: the capture "${id}" of ${was.url} is replaced by the one of ${url}: same route, another local address.`);
      say(id, pageIdFor(url), url);
      return id;
    },
    named(id, url) {
      const mine = addressOf(url, here);
      const was = stored(id);
      const theirs = was && !was.journey && addressOf(was.requested ?? was.url, here);
      if (was && (!theirs || (!same(theirs, mine) && !alike(mine, theirs, here))))
        console.error(`ultra11y: the capture "${id}" of ${was.url} is replaced by the one of ${url}, declared under that name.`);
      claims.set(id, mine);
      return id;
    },
    state(id, journey, step) {
      const key = `${journey}#${step}`;
      const was = stored(id);
      const free = (!claims.has(id) || claims.get(id) === key) && !sample.has(id) && (!was || was.journey?.name === journey);
      const own = free ? id : `${id}-${short(key)}`;
      claims.set(own, key);
      say(own, id, `journey ${journey}, step ${step}`);
      return own;
    },
  };
  return ids;
}
