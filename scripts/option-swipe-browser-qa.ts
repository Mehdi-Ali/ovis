import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type CDPSession, type Page } from "playwright-core";
import panes from "../site/demo/fixtures/panes.json";
import { chromePath } from "./chrome-path.ts";
import { buildDemoApp } from "./demo-build.ts";
import { serveDemo } from "./demo-server.ts";

// A question whose options have pictures, in the demo app, with a finger's and a wheel's own
// events: a swipe turns to the next option and answers nothing, a tap on a picture opens the
// chat's viewer, long text scrolls, and a question without pictures is drawn as before.
// OPTION_SWIPE_SHOTS=<dir> saves screenshots there; OPTION_SWIPE_PICTURES=<dir> draws the options
// with that folder's 1.png to 4.png instead of plain colours.
const app = mkdtempSync(join(tmpdir(), "ovis-option-swipe-"));
const shots = process.env["OPTION_SWIPE_SHOTS"] ?? null;
const pictures = process.env["OPTION_SWIPE_PICTURES"] ?? null;
const COLOURS = ["#5b7f57", "#7f5757", "#57697f", "#7a6a3f"];

const LABELS = ["Second bar", "Ring on the ground (Recommended)", "The body shows it", "Icon over the head"];
const NOTES = ["Exact, but small on a phone", "Easy to see, close to where you look", "Most natural, least exact", "Can show attack, shield, heal, slow"];
const LONG = "A circle grows on the ground, then everybody inside takes damage. Players step out of the circle. ".repeat(12).trim();
const drawn = LABELS.map((label, at) => `${label.replace(" (Recommended)", "")} (D:/pics/${at + 1}.png)`).join("\n");
const question = (id: string, more: Record<string, unknown> = {}) => ({
  id, agent: "claude", kind: "question", title: "Charge", question: "How does a player see that the attack is charging?", body: null,
  options: [...LABELS.map((label, at) => ({ label, description: NOTES[at]! })), { label: "Type something.", description: null }],
  multi_select: false, custom_option_index: 4, can_chat_about: true, screen_words: `I drew every option.\n\n${drawn}`, ...more,
});

interface Look { count: string | null; scrollTop: number; scrolls: boolean; share: number; header: number; viewer: boolean; drawer: number; answers: Record<string, unknown>[]; focus: string | null }
const look = (page: Page): Promise<Look> => page.evaluate(() => {
  const card = document.querySelector<HTMLElement>(".prompt-card")!;
  const app = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-height")) || window.innerHeight;
  return {
    count: document.querySelector(".option-swipe-count")?.textContent ?? null,
    scrollTop: card.scrollTop, scrolls: card.scrollHeight > card.clientHeight + 1, share: card.offsetHeight / app,
    header: card.querySelector(".prompt-card-header")!.getBoundingClientRect().top - card.getBoundingClientRect().top,
    viewer: document.querySelector(".image-lightbox") !== null,
    drawer: document.getElementById("workspace-drawer")?.getBoundingClientRect().right ?? 0,
    answers: (window as unknown as { formAnswers: Record<string, unknown>[] }).formAnswers,
    focus: document.activeElement?.closest(".option-slide")?.querySelector(".prompt-card-number > .visually-hidden")?.textContent ?? null,
  };
});
const counted = (page: Page, at: number): Promise<unknown> => page.locator(".option-swipe-count", { hasText: new RegExp(`^Option ${at} of 4$`) }).waitFor();
/** The track rests: two frames in a row at one place. */
const still = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => {
  const track = document.querySelector(".option-swipe-track")!, card = document.querySelector(".prompt-card")!;
  let last = "", same = 0;
  const frame = (): void => {
    const now = `${track.scrollLeft} ${card.scrollTop}`;
    same = now === last ? same + 1 : 0;
    last = now;
    if (same > 12) resolve(); else requestAnimationFrame(frame);
  };
  frame();
}));
const middle = async (page: Page, selector: string): Promise<{ x: number; y: number }> => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const swipe = async (page: Page, cdp: CDPSession, from: { x: number; y: number }, dx: number, dy: number): Promise<void> => {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= 10; step += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + dx * step / 10, y: from.y + dy * step / 10 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await still(page);
};
const loaded = (page: Page): Promise<unknown> => page.waitForFunction(() => {
  const image = document.querySelector<HTMLImageElement>(".option-slide.is-current .markdown-image");
  return image !== null && image.closest(".is-loading") === null && image.naturalWidth > 0;
});
const PICTURE = ".option-slide.is-current .markdown-image-open";
const ROW = ".option-slide.is-current .prompt-card-option";

try {
  await buildDemoApp(app);
  const index = join(app, "index.html");
  const html = readFileSync(index, "utf8");
  const form = `<script>(() => {
    const demo = window.fetch, web = ${JSON.stringify(panes.web)};
    window.formPrompt = null;
    window.formAnswers = [];
    const json = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
    window.fetch = (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
      const mine = window.formPrompt !== null && url.searchParams.get("pane_id") === web;
      if (url.pathname === "/api/pane/prompt" && mine) return json({ prompt: window.formPrompt, suggestion: null });
      if (url.pathname === "/api/pane/prompt/answer") { window.formAnswers.push(JSON.parse(init.body)); window.formPrompt = null; return json({ ok: true }); }
      const path = url.searchParams.get("path") ?? "";
      if (url.pathname === "/api/fs/stat" && path.startsWith("D:/pics/")) return path.includes("gone") ? json({ error: { code: "not_found", message: "gone" } }, 404)
        : json({ path, name: path.slice(8), size: 1000, modified: "2026-01-01T00:00:00Z", mime: "image/png", kind: "image" });
      return demo(input, init);
    };
  })();</script>`;
  writeFileSync(index, html.replace(/<script type="module"/, () => `<script src="./demo-transport.js"></script>\n    ${form}\n    <script type="module"`));
  const server = serveDemo(app);
  if (shots !== null) mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  try {
    const open = async (prompt: unknown, phone: boolean): Promise<{ page: Page; cdp: CDPSession; done: (name: string) => Promise<void>; shot: (name: string) => Promise<void> }> => {
      const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: "en-US" } : { viewport: { width: 1280, height: 800 }, locale: "en-US" });
      await context.route("**/api/fs/file*", (route) => {
        const at = Number(/(\d)\.png/.exec(route.request().url())?.[1] ?? 1);
        return pictures !== null ? route.fulfill({ path: join(pictures, `${at}.png`) })
          : route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="440"><rect width="760" height="440" fill="${COLOURS[at - 1]}"/><text x="380" y="260" font-size="120" text-anchor="middle" fill="#fff">${at}</text></svg>` });
      });
      await context.addInitScript((next) => {
        Reflect.set(window, "__ovisDemoHoldTurn", true);
        localStorage.setItem("ovis:settings", JSON.stringify({ language: "en", theme: "dark", enterSends: true }));
        localStorage.setItem("ovis:enter-sends", "true");
        localStorage.setItem("ovis:pane-lifetime:local", "demo-local");
        window.addEventListener("DOMContentLoaded", () => { Reflect.set(window, "formPrompt", next); });
      }, prompt);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.port}/herdr-web-ui/demo/app/?pane=${encodeURIComponent(panes.web)}`);
      await page.locator(".prompt-card").waitFor();
      return {
        page, cdp: await context.newCDPSession(page),
        shot: async (name) => { if (shots !== null) await page.screenshot({ path: join(shots, `${name}.png`) }); },
        done: async (name) => { assert.deepEqual(errors, [], `${name}: no page error`); await context.close(); console.log(`PASS ${name}`); },
      };
    };

    {
      const { page, cdp, shot, done } = await open(question("phone"), true);
      await loaded(page);
      await counted(page, 1);
      await shot("phone-four");
      assert.equal(await page.locator(".prompt-card-words-text").innerText(), "I drew every option.", "the words keep what is not a picture");
      assert.ok((await look(page)).share <= 0.81, "at most 80% of the app");
      await swipe(page, cdp, await middle(page, PICTURE), -200, 0);
      await counted(page, 2);
      await swipe(page, cdp, await middle(page, ROW), -200, 0);
      await counted(page, 3);
      let now = await look(page);
      assert.deepEqual([now.answers.length, now.viewer], [0, false], "a swipe over a picture or an answer presses neither");
      const picture = await middle(page, PICTURE);
      await page.touchscreen.tap(picture.x, picture.y);
      await page.locator(".image-lightbox").waitFor();
      await shot("phone-viewer");
      await page.locator(".image-lightbox").getByRole("button", { name: "Close" }).first().tap();
      await page.locator(".image-lightbox").waitFor({ state: "detached" });
      await still(page);
      now = await look(page);
      assert.deepEqual([now.count, now.answers.length], ["Option 3 of 4", 0], "the viewer closes on the same option, unanswered");
      const track = (await page.locator(".option-swipe-track").boundingBox())!;
      await swipe(page, cdp, { x: track.x + 4, y: picture.y }, 220, 0);
      await counted(page, 2);
      assert.ok((await look(page)).drawer <= 0, "a swipe back does not pull the drawer out");
      const beside = await middle(page, ROW);
      await page.touchscreen.tap(track.x + track.width - 6, beside.y);
      await counted(page, 3);
      await still(page);
      assert.equal((await look(page)).answers.length, 0, "the edge of the next option brings it in and does not answer");
      const row = await middle(page, ROW);
      await page.touchscreen.tap(row.x, row.y);
      await page.waitForFunction(() => (window as unknown as { formAnswers: unknown[] }).formAnswers.length === 1);
      assert.equal(await page.evaluate(() => (window as unknown as { formAnswers: { option_index: number }[] }).formAnswers[0]!.option_index), 2, "a tap on the row answers it");
      await done("phone: swipe, tap to open, tap to answer");
    }
    {
      const long = question("long", { options: LABELS.map((label) => ({ label, description: LONG })), custom_option_index: null });
      const { page, cdp, shot, done } = await open(long, true);
      await loaded(page);
      const from = await middle(page, PICTURE);
      await swipe(page, cdp, from, 0, -220);
      const now = await look(page);
      assert.ok(now.scrolls && now.scrollTop > 100, `a finger on the picture scrolls the card (${now.scrollTop})`);
      assert.deepEqual([now.count, now.answers.length, now.viewer], ["Option 1 of 4", 0, false]);
      assert.ok(Math.abs(now.header) <= 2, `the header stays (${now.header})`);
      await shot("phone-long-scrolled");
      for (let turn = 0; turn < 6; turn += 1) await swipe(page, cdp, { x: 195, y: 560 }, 0, -300);
      const dismiss = (await page.locator(".prompt-card-dismiss").first().boundingBox())!, card = (await page.locator(".prompt-card").boundingBox())!;
      assert.ok(dismiss.y + dismiss.height <= card.y + card.height + 1, "the card scrolls to its last button");
      await done("phone: long text scrolls under the header");
    }
    {
      const { page, shot, done } = await open(question("desk"), false);
      await loaded(page);
      await shot("desktop-four");
      const next = (await page.locator(".option-slide").nth(1).locator(".prompt-card-option").boundingBox())!;
      await page.mouse.dblclick(next.x + 120, next.y + 10);
      await counted(page, 2);
      await still(page);
      assert.equal((await look(page)).answers.length, 0, "a double click on the option beside it only brings it in");
      await page.waitForTimeout(600);
      const wide = (await page.locator(".option-swipe-track").boundingBox())!;
      await page.mouse.move(wide.x + wide.width * 0.9, next.y + 10);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForFunction((x) => document.elementFromPoint(x[0]!, x[1]!)?.closest(".option-slide")?.getAttribute("aria-label") === "Option 4 of 4", [wide.x + wide.width * 0.9, next.y + 10]);
      await page.evaluate(() => document.addEventListener("click", (event) => { Reflect.set(window, "secondDetail", event.detail); }, { capture: true, once: true }));
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      assert.equal(await page.evaluate(() => Reflect.get(window, "secondDetail")), 2);
      await still(page);
      await counted(page, 3);
      assert.equal((await look(page)).answers.length, 0, "a slow double click brings in one option, not the one after it too");
      await page.getByRole("button", { name: "Previous option" }).click();
      await counted(page, 2);
      await still(page);
      await page.locator(ROW).focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await counted(page, 4);
      await still(page);
      assert.equal((await look(page)).focus, "4.", "the focus goes along with the arrows");
      await page.getByRole("button", { name: "Previous option" }).click();
      await counted(page, 3);
      await page.getByRole("button", { name: "Next option" }).click();
      await counted(page, 4);
      await still(page);
      await page.locator(ROW).focus();
      await page.keyboard.press("ArrowLeft");
      await counted(page, 3);
      await still(page);
      const field = page.locator(".prompt-card-custom input");
      await field.fill("my own");
      await field.press("ArrowLeft");
      await still(page);
      assert.equal((await look(page)).count, "Option 3 of 4", "Left in the text field moves the caret only");
      const over = await middle(page, PICTURE);
      await page.mouse.move(over.x, over.y);
      await page.mouse.wheel(-400, 0);
      await counted(page, 2);
      await still(page);
      await page.locator(PICTURE).click();
      await page.locator(".image-lightbox").waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".image-lightbox").waitFor({ state: "detached" });
      await still(page);
      assert.equal((await look(page)).count, "Option 2 of 4");
      await page.locator(".composer-text").fill("4");
      await page.locator(".composer-text").press("Enter");
      await page.waitForFunction(() => (window as unknown as { formAnswers: unknown[] }).formAnswers.length === 1);
      assert.equal(await page.evaluate(() => (window as unknown as { formAnswers: { option_index: number }[] }).formAnswers[0]!.option_index), 3);
      await done("desktop: arrows, keys, wheel, viewer, a typed number");
    }
    {
      const { page, done } = await open(question("desk-long", { options: LABELS.map((label) => ({ label, description: LONG })), custom_option_index: null }), false);
      await loaded(page);
      const over = await middle(page, PICTURE);
      await page.mouse.move(over.x, over.y);
      await page.mouse.wheel(0, 300);
      await still(page);
      const now = await look(page);
      assert.ok(now.scrollTop > 50, "the wheel over a picture scrolls the card");
      assert.equal(now.count, "Option 1 of 4");
      await done("desktop: the wheel scrolls long text");
    }
    {
      const { page, shot, done } = await open(question("multi", { multi_select: true, screen_words: `${drawn.replace("D:/pics/2.png", "D:/pics/gone2.png")}` }), true);
      await page.locator(ROW).tap();
      await page.evaluate(() => document.querySelector(".option-swipe-track")!.scrollTo({ left: 300 }));
      await counted(page, 2);
      await still(page);
      await page.locator(".option-slide.is-current").getByRole("button", { name: "Try again" }).waitFor();
      await shot("phone-multi-missing");
      await page.locator(ROW).tap();
      await page.locator(".prompt-card-submit").tap();
      await page.waitForFunction(() => (window as unknown as { formAnswers: unknown[] }).formAnswers.length === 1);
      assert.deepEqual(await page.evaluate(() => (window as unknown as { formAnswers: { option_indices: number[] }[] }).formAnswers[0]!.option_indices), [0, 1]);
      await done("phone: several picks, and a picture that is gone");
    }
    {
      const { page, done } = await open(question("late", { screen_words: null }), false);
      await page.locator(".prompt-card-option").nth(2).focus();
      await page.evaluate((words) => {
        const at = window as unknown as { formPrompt: Record<string, unknown> };
        at.formPrompt = { ...at.formPrompt, screen_words: words };
      }, drawn);
      await counted(page, 3);
      await still(page);
      assert.equal((await look(page)).focus, "3.", "pictures that come later leave the focus on its option");
      await done("desktop: pictures that come after the card");
    }
    for (const away of [true, false]) {
      const { page, done } = await open(question(`late-${away}`, { screen_words: null }), false);
      await page.locator(".prompt-card-option").nth(2).focus();
      if (away) await page.evaluate(() => {
        // another window comes to the front: the row's blur, while it stays the active element
        document.hasFocus = () => false;
        document.activeElement!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      });
      else await page.locator(".composer-text").click();
      await page.evaluate((words) => {
        const at = window as unknown as { formPrompt: Record<string, unknown> };
        at.formPrompt = { ...at.formPrompt, screen_words: words };
      }, drawn);
      await counted(page, away ? 3 : 1);
      await still(page);
      if (away) assert.equal((await look(page)).focus, "3.", "a window in the background keeps the focus on its option");
      else assert.ok(await page.evaluate(() => document.activeElement?.closest(".composer-text") !== null), "the message box keeps the focus");
      await done(away ? "desktop: pictures that come while the window is in the background" : "desktop: pictures that come while the user types elsewhere");
    }
    {
      const { page, shot, done } = await open(question("plain", { screen_words: null }), true);
      assert.equal(await page.locator(".option-swipe, .has-pictures").count(), 0);
      assert.equal(await page.locator(".prompt-card-options > .prompt-card-option").count(), 4, "flat rows, as before");
      assert.ok((await look(page)).share <= 0.61, "at most 60% of the app");
      await shot("phone-plain");
      await done("phone: a question without pictures is as before");
    }
  } finally {
    await browser.close();
    server.stop();
  }
} finally {
  rmSync(app, { recursive: true, force: true });
}
