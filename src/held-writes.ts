// NOTHING IS SENT UNLESS THE USER SAID SO. A replayed journey and a local scan act on pages that are
// often real ones: what their actions make a page write is held back here, whatever the control, the
// moment and the way it is sent (a form, a script, a beacon).
//
// THE BOUNDARY is the document that was acted upon. What a page sends by itself while it loads leaves:
// most pages read with POST (search, GraphQL, analytics), and opening an address is all it takes to
// trigger it. From the first action on a document, every request that writes is held, however late,
// until another document takes its place; on that one too when an instrument led there (`arm`), since its
// next keystroke may already be on its way. A read stays one: GET, HEAD, OPTIONS, and the query a GraphQL
// body spells out, sent with POST to what is known to be a GraphQL endpoint. A header that calls a POST a
// GET makes no read of it: the server may not know that header. In doubt, held.
//
// A SEARCH AND AN ANSWER ABOUT CONSENT are the user's own request (`admit`), and nothing else is: the
// control only says what the action is for, the request has to say it as well. Never a PUT, a PATCH or a
// DELETE, nor what the page had pending for another reason.
//
// What cannot be held: a WebSocket already open, and, with a Playwright that does not route them, the
// requests a service worker makes itself.

// Playwright crosses the boundary untyped (see src/scan-local.ts).
type Any = any;

/** What becomes of a write: it is held, it is answered here, it reaches the server. `open`: nobody has
 *  acted on this document yet. */
export type WritePolicy = "open" | "hold" | "real" | { status: number; body?: unknown };

const HOLD_FLAG = "window.__u11yHold";

/** The browser sends what a page posts while it is being left without asking anybody: no route sees it.
 *  Installed before the page's own scripts, so this listener runs first. */
export const LEAVING_HOOK = `(() => {
  window.addEventListener('pagehide', () => {
    if (!${HOLD_FLAG}) return;
    navigator.sendBeacon = () => true;
    const send = window.fetch;
    const reads = /^(?:GET|HEAD|OPTIONS)$/i;
    const acts = (what, how) => new Headers((how && how.headers) || (what && what.headers) || {}).get('x-http-method-override') || 'GET';
    window.fetch = (what, how) => reads.test((how && how.method) || (what && what.method) || 'GET') && reads.test(acts(what, how)) ? send(what, how) : new Promise(() => {});
  }, true);
})()`;

const address = (url: string): string => url.split("#")[0]!;
const TUNNELLED = /(?:^|&)_method=(put|patch|delete)\b|name="_method"\s+(put|patch|delete)\b/i;
const bodyOf = (r: Any): string => {
  try {
    return (r.postData() as string | null) ?? "";
  } catch {
    return "";
  }
};
const READS = /^(?:GET|HEAD|OPTIONS)$/;
/** The methods a server may act upon: the one the request was sent with, and those it asks to be read as.
 *  A form can only send a POST, so frameworks read the real one from a header or from a field; the
 *  others ignore both. Which of the two is listening cannot be known from here: every one counts. */
const methodsOf = (r: Any): string[] => {
  const asked = r.headers()["x-http-method-override"] as string | undefined;
  const sent = String(r.method()).toUpperCase();
  const field = sent === "POST" ? TUNNELLED.exec(bodyOf(r)) : null;
  return [sent, asked, field?.[1] ?? field?.[2]].filter((m) => m !== undefined).map((m) => m.trim().toUpperCase());
};
const isWrite = (r: Any): boolean => methodsOf(r).some((m) => !READS.test(m));
/** A POST, and nothing in it that asks for a PUT, a PATCH or a DELETE. */
const isPost = (r: Any): boolean => {
  const [sent, ...asked] = methodsOf(r);
  return sent === "POST" && asked.every((m) => m === "POST" || READS.test(m));
};

/** A GraphQL query: the one read whose body says that it is one. */
export function readsGraphql(body: string | null | undefined): boolean {
  if (!body || !/^\s*[[{]/.test(body)) return false;
  try {
    const raw = JSON.parse(body) as unknown;
    const asked = (Array.isArray(raw) ? raw : [raw]) as { query?: unknown }[];
    return (
      asked.length > 0 &&
      asked.every((q) => typeof q?.query === "string" && /^(?:\s|#.*\n)*(?:query\b|fragment\b|\{)/.test(q.query) && !/\bmutation\b/.test(q.query))
    );
  } catch {
    return false;
  }
}

/** Does this request read through GraphQL? Its body is not enough: any endpoint may take a `query`, a
 *  saved search for one. It is a POST, to an address named after GraphQL or declared as such. */
function readsThroughGraphql(r: Any): boolean {
  if (!isPost(r)) return false;
  const { "content-type": type = "", accept = "" } = r.headers() as Record<string, string>;
  const raw = /^application\/graphql\s*(?:;|$)/i.test(type);
  const declared = raw || /application\/graphql(?:-response)?\+json/i.test(`${type} ${accept}`);
  let path = "";
  try {
    path = new URL(r.url()).pathname;
  } catch {
    /* no address, no endpoint */
  }
  if (!declared && !/(?:^|\/)_?(?:graphql|gql)(?:\.\w+)?(?:\/|$)/i.test(path)) return false;
  return readsGraphql(raw ? JSON.stringify({ query: bodyOf(r) }) : bodyOf(r));
}

/** What the action in progress is for, when that is a request of the user's own. */
export interface Purpose {
  for: "search" | "consent";
  /** Where the form around the control sends its entries with POST. `stated`: it names the address
   *  itself, so a script that sends them in its place is recognised too. */
  form?: { to: string; stated: boolean };
}

/** An address that only answers a search: the last word of its path says so, and none says that
 *  something is kept. `/searches` and `/saved/search` make a new saved search. */
const SEARCHES = /\/(?:_?m?search|multi[-_]?search|recherche[rz]?|suggest(?:ions?)?|autocomplete)(?:\.\w+)?\/?$|\/indexes\/[^/]+\/quer(?:y|ies)\/?$/i;
const KEEPS = /sav(?:e|ed|ing)\b|favou?rit|alert|histor|subscri|enregistr|abonne/i;
/** The managers that record an answer on a server name what they record in the address. */
const CONSENTS = /consent|consensu|cookie|privacy|gdpr|rgpd|\btcf|didomi|axept|complianz/i;

/** Does this write serve the purpose of the action? */
function serves(r: Any, purpose: Purpose, navigates: boolean, here: string): boolean {
  if (!isPost(r)) return false;
  const to = r.url() as string;
  const { form } = purpose;
  if (form && (navigates || form.stated) && address(to) === address(form.to)) return true;
  if (navigates) return false;
  try {
    const u = new URL(to);
    if (purpose.for === "search") return SEARCHES.test(u.pathname) && !KEEPS.test(u.pathname);
    // The name of the site itself says nothing of what one of its addresses does.
    return CONSENTS.test(u.origin === new URL(here).origin ? u.pathname : u.host + u.pathname);
  } catch {
    return false;
  }
}

export interface WriteGate {
  /** The document is about to be acted upon. */
  act(policy: Exclude<WritePolicy, "open">): Promise<void>;
  /** The action about to be done is a request of the user's own: what serves it leaves, until the next
   *  call. Everything else it makes the page write is held as before. */
  admit(purpose: Purpose): void;
  /** An instrument is about to act: hold, unless the step in progress said otherwise, and go on holding
   *  on the page its keystrokes may lead to, until `disarm` or the next action. */
  arm(): Promise<void>;
  /** The instrument is done: another page loads as it wants again. */
  disarm(): void;
  /** The document is being left for another one: whatever was said for it is over. */
  leave(): Promise<void>;
  /** Answer the pages asked for in the server's place too, while the action lasts. */
  answerPages(on: boolean): void;
  /** Refuse to leave the page, from now on. */
  stay(): void;
  /** What was held since the last call, named once each. */
  taken(): string[];
}

export interface GateEvents {
  /** What became of a write. `real` without a status: no answer came. */
  on?(request: Any, as: "held" | "simulated" | "real", status?: number): void;
}

export async function gateWrites(context: Any, page: Any, events: GateEvents = {}): Promise<WriteGate> {
  let policy: WritePolicy = "open";
  let acted = false;
  let pages = false;
  let staying = false;
  let armed = false;
  let routed = false;
  let coming: Any;
  let purpose: Purpose | undefined;
  const held: string[] = [];
  await context.addInitScript(LEAVING_HOOK);

  const main = (r: Any): boolean => {
    try {
      return r.frame() === page.mainFrame();
    } catch {
      return false; // a window that is opening, or a service worker
    }
  };
  /** Another window has no life of its own here: it was opened by an action. */
  const elsewhere = (r: Any): boolean => {
    try {
      return r.frame().page() !== page;
    } catch {
      return r.isNavigationRequest();
    }
  };
  const named = (r: Any): string => {
    let to = r.url() as string;
    try {
      const u = new URL(to);
      to = (u.origin === new URL(page.url()).origin ? u.pathname : u.host + u.pathname).slice(0, 120);
    } catch {
      /* as it is */
    }
    return `${r.method()} ${to}`;
  };
  const hold = (route: Any, r: Any): Promise<void> => {
    const what = named(r);
    if (!held.includes(what)) held.push(what);
    events.on?.(r, "held");
    return route.abort("aborted");
  };

  const handler = async (route: Any, r: Any): Promise<void> => {
    const write = isWrite(r);
    const navigates = r.isNavigationRequest() && r.resourceType() === "document";
    const now: WritePolicy = policy === "open" && acted && elsewhere(r) ? "hold" : policy;
    if (staying && navigates && (main(r) || elsewhere(r))) return hold(route, r);
    if (now === "open" || now === "real") return route.fallback();
    if (now === "hold") {
      const leaves = !write || (!navigates && readsThroughGraphql(r)) || (purpose && serves(r, purpose, navigates, page.url()));
      return leaves ? route.fallback() : hold(route, r);
    }
    if (!write && !(navigates && pages)) return route.fallback();
    // A whole page in answer needs a page to show: without one, the form stays where it is.
    if (navigates && typeof now.body !== "string") return hold(route, r);
    events.on?.(r, "simulated", now.status);
    const text = typeof now.body === "string";
    await route.fulfill({
      status: now.status,
      contentType: navigates ? "text/html; charset=utf-8" : text ? "text/plain; charset=utf-8" : "application/json",
      headers: { "access-control-allow-origin": r.headers().origin ?? "*", "access-control-allow-credentials": "true" },
      body: text ? (now.body as string) : JSON.stringify(now.body ?? {}),
    });
  };

  // Another document takes the place of the one acted upon: what it sends while it loads is its own.
  page.on("request", (r: Any) => {
    if (r.isNavigationRequest() && main(r)) coming = r;
  });
  page.on("requestfailed", (r: Any) => {
    if (r === coming) coming = undefined;
    if (policy === "real" && isWrite(r)) events.on?.(r, "real");
  });
  page.on("response", (res: Any) => {
    const r = res.request();
    if (policy === "real" && isWrite(r)) events.on?.(r, "real", res.status() as number);
    if (r === coming && /^(?:204|205)$/.test(String(res.status()))) coming = undefined;
  });
  page.on("download", () => {
    coming = undefined;
  });
  page.on("framenavigated", (f: Any) => {
    // The page may rewrite its own address meanwhile: that is no other document.
    if (f !== page.mainFrame() || !coming || address(coming.url()) !== address(f.url())) return;
    coming = undefined;
    if (policy !== "hold") return;
    // Unless an instrument brought it here: its next keystroke may already be on its way.
    if (staying || armed) void f.evaluate(`(${HOLD_FLAG} = true)`).catch(() => {});
    else policy = "open";
  });

  const set = async (next: WritePolicy): Promise<void> => {
    policy = next;
    purpose = undefined;
    acted = true;
    // Installed with the first action: routing turns the browser's cache off.
    if (!routed) {
      routed = true;
      await context.route("**/*", handler);
    }
    const on = next !== "open" && next !== "real";
    const told = page.frames().map((f: Any) => f.evaluate(`(${HOLD_FLAG} = ${on})`).catch(() => {}));
    await told[0]; // a frame that never loads does not answer
  };
  return {
    act: (p) => {
      armed = false;
      return set(p);
    },
    admit: (p) => {
      purpose = p;
    },
    arm: () => {
      armed = true;
      return set(policy === "open" ? "hold" : policy);
    },
    disarm: () => {
      armed = false;
    },
    leave: async () => {
      armed = false;
      if (acted) await set("hold");
    },
    answerPages: (on) => {
      pages = on;
    },
    stay: () => {
      staying = true;
    },
    taken: () => held.splice(0),
  };
}
