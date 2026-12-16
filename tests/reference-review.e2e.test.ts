// The page of the human review (#273) in a real browser: two answers given with the keyboard alone,
// exported, then recorded on a private copy of the reference. The page is held to axe on each kind
// of screen, since it is read by the people who check the others.
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadReference, PENDING, REFERENCE_DIR, truthFiles } from "../scripts/reference-corpus.mjs";
import { main, STRINGS } from "../scripts/reference-review.mjs";

let browser: Browser | undefined;
let context: BrowserContext;
let page: Page;
let root = "";
let dir = "";
const said: string[] = [];
const command = (...argv: string[]) => {
  said.length = 0;
  const say = (line: string) => void said.push(line);
  return main(argv, { dir, env: {}, log: say, error: say });
};

beforeAll(async () => {
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch();
  } catch {
    if (process.env.ULTRA11Y_REQUIRE_BROWSER === "1") throw new Error("ULTRA11Y_REQUIRE_BROWSER=1 but no Chromium could be launched");
    return;
  }
  root = mkdtempSync(join(tmpdir(), "u11y-review-page-"));
  dir = join(root, "rgaa-golden");
  cpSync(REFERENCE_DIR, dir, { recursive: true });
  cpSync(join(REFERENCE_DIR, "..", "full-audit-app"), join(root, "full-audit-app"), { recursive: true });
  expect(await command("--out", join(root, "review.html"), "--lang", "fr"), said.join("\n")).toBe(0);
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  page = await context.newPage();
  await page.goto(pathToFileURL(join(root, "review.html")).href);
});
afterAll(async () => {
  await browser?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

/** Press Tab until `selector` has the focus. */
async function tabTo(selector: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    if (await page.locator(":focus").evaluateAll((els, s) => els.some((e: any) => e.matches(s)), selector)) return;
  }
  throw new Error(`Tab never reaches ${selector}`);
}

describe("the review page", () => {
  it("shows the official test, both twins, and the subject framed on the recorded page", async ({ skip }) => {
    if (!browser) return skip();
    const text = await page.locator("main").innerText();
    expect(text).toContain("Test 1.1.1");
    expect(text).toContain("Conforme (C)");
    expect(text).toContain("Non conforme (NC)");
    expect(await page.locator(".card").count()).toBe(2);
    // The frame holds the drawing, wherever this machine's fonts put it.
    for (const shot of await page.locator("figure .shot").all()) {
      const [frame, picture] = [await shot.locator("span").boundingBox(), await shot.boundingBox()];
      expect(frame!.width / frame!.height).toBeCloseTo(200 / 120, 1);
      expect(frame!.x).toBeGreaterThan(picture!.x);
      expect(frame!.y + frame!.height).toBeLessThan(picture!.y + picture!.height);
    }
  });

  it("is answered, exported and recorded with the keyboard alone", async ({ skip }) => {
    if (!browser) return skip();
    const [first, second] = ["a-case-entrance-drawing", "b-case-entrance-drawing"];
    await tabTo(`[name="answer-${first}"]`);
    await page.keyboard.press("Space");
    await tabTo(`[name="answer-${second}"]`);
    await page.keyboard.press("ArrowDown"); // the second choice: « I disagree »
    expect(await page.locator("#answered").innerText()).toMatch(/^Réponses : 1 sur \d+$/);
    // A disagreement cannot be written over by the button that agrees with both.
    expect(await page.locator("#agree-all").isHidden()).toBe(true);

    await tabTo(`#comment-${second}`);
    await page.keyboard.press("Tab");
    expect(await page.locator(`#error-${second}`).innerText()).toBe(STRINGS.fr.commentError);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.type("Le dessin est décoratif.");
    expect(await page.locator(`#error-${second}`).isHidden()).toBe(true);
    expect(await page.locator("#answered").innerText()).toMatch(/^Réponses : 2 sur \d+$/);

    await tabTo("#next");
    await page.keyboard.press("Enter");
    expect(await page.locator("#screen-title").evaluate((h: any) => h === h.ownerDocument.activeElement)).toBe(true);
    expect(await page.locator("#screen-title").innerText()).toContain("logo image");

    await page.reload(); // the answers are kept
    expect(await page.locator("#answered").innerText()).toMatch(/^Réponses : 2 sur \d+$/);
    await tabTo("#export");
    const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
    const file = join(root, "answers.json");
    await download.saveAs(file);

    expect(await command("--apply", file, "--by", "Reviewer One"), said.join("\n")).toBe(0);
    expect(said.join("\n")).toContain("b/case/entrance-drawing (disagree): Le dessin est décoratif.");
    const entries = truthFiles(loadReference(dir)).flatMap((f) => f.entries);
    expect(entries.filter((e) => e.row.review && e.row.review !== PENDING).map((e) => e.key)).toEqual(["a/case/entrance-drawing"]);
  });

  it("takes an exported file back, and leaves out an answer to another entry", async ({ skip }) => {
    if (!browser) return skip();
    const file = JSON.parse(readFileSync(join(root, "answers.json"), "utf8"));
    file.answers["a/case/logo-image"] = { answer: "agree", comment: "", sha: "0".repeat(64) };
    await page.evaluate("localStorage.clear()");
    await page.reload();
    expect(await page.locator("#answered").innerText()).toMatch(/: 0 sur/);
    await page.locator("#import-file").setInputFiles({ name: "a.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await page.locator("#import button").click();
    await expect.poll(() => page.locator("#said").innerText()).toMatch(/^Réponses importées : 2\. Réponses écartées, .* : 1\.$/);
    expect(await page.locator("#answered").innerText()).toMatch(/: 2 sur/);
  });

  it("frames every element a failure of the golden page bears on, and names its test", async ({ skip }) => {
    if (!browser) return skip();
    await page.evaluate(`filter.state = "all"; choose(); go(list.findIndex((s) => s.keys.includes("non-conforme/criterion/6.2")));`);
    const card = page.locator(".card", { hasText: "non-conforme.html" });
    expect(await card.innerText()).toContain("a[href='/profil'], a[href='/aide'] (Test 6.2.1)");
    expect(await card.locator("figure .shot span").count()).toBeGreaterThanOrEqual(1);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.evaluate(`go(list.findIndex((s) => s.keys.includes("non-conforme/criterion/8.2")));`);
    expect(await card.locator(".forbids li").count()).toBe(5);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  it("raises nothing with axe, on each kind of screen, and fits a narrow window", async ({ skip }) => {
    if (!browser) return skip();
    const { AxeBuilder } = await import("@axe-core/playwright");
    for (const phase of ["cases", "lines", "traps"]) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.evaluate(
        `filter.state = "all"; choose(); go(list.findIndex((s) => s.phase === "${phase}")); document.querySelectorAll("details").forEach((d) => { d.open = true; }); document.querySelector("[value=disagree]").click(); document.querySelector("textarea").focus(); document.querySelector("textarea").blur();`,
      );
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`),
        phase,
      ).toEqual([]);
      await page.setViewportSize({ width: 320, height: 800 });
      expect(await page.evaluate("document.documentElement.scrollWidth"), phase).toBeLessThanOrEqual(320);
    }
  });
});
