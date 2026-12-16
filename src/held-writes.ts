// NOTHING IS SENT UNLESS THE USER SAID SO. A replayed journey and a local scan act on pages that are
// often real ones: what their actions make a page write is held back here, whatever the control, the
// moment and the way it is sent (a form, a script, a beacon).
//
// THE BOUNDARY is the document that was acted upon. What a page sends by itself while it loads leaves:
// most pages read with POST (search, GraphQL, analytics), and opening an address is all it takes to
// trigger it. From the first action on a document, every request that writes is held, however late,
// until another document takes its place. A read stays one: GET, HEAD, OPTIONS, and the query a GraphQL
// body spells out.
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
    window.fetch = (what, how) => /^(?:GET|HEAD|OPTIONS)$/i.test((how && how.method) || (what && what.method) || 'GET') ? send(what, how) : new Promise(() => {});
  }, true);
})()`;

const address = (url: string): string => url.split("#")[0]!;
const isWrite = (r: Any): boolean => !/^(?:GET|HEAD|OPTIONS)$/i.test(r.method());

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

export interface WriteGate {
  /** The document is about to be acted upon. */
  act(policy: Exclude<WritePolicy, "open">): Promise<void>;
  /** What the control does is what the user asked for: its requests leave. */
  allow(): Promise<void>;
  /** An instrument is about to act: hold, unless the step in progress said otherwise. */
  arm(): Promise<void>;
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
  let routed = false;
  let coming: Any;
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
    if (now === "hold") return write && !(!navigates && readsGraphql(r.postData())) ? hold(route, r) : route.fallback();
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
    if (policy === "hold") policy = "open";
  });

  const set = async (next: WritePolicy): Promise<void> => {
    policy = next;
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
    act: (p) => set(p),
    allow: () => set("open"),
    arm: () => set(policy === "open" ? "hold" : policy),
    leave: async () => {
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
