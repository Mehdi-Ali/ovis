/**
 * What a quote says to the agent: its first and last words, the words around it when it stands twice,
 * and the whole text once the reply was compacted. All files and HTTP traffic stay in this disposable,
 * loopback-only app; no herdr session is opened.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { appFaces } from "./app-faces.ts";
import panes from "../site/demo/fixtures/panes.json";
import { buildDemoApp } from "./demo-build.ts";
import { chromePath } from "./chrome-path.ts";
import { serveDemo } from "./demo-server.ts";

const playwrightCore = "playwright-core";
const { chromium } = (await import(playwrightCore)) as typeof import("playwright-core");

const app = mkdtempSync(join(tmpdir(), "herdr-quote-pointer-demo-"));
const evidence = process.env.UI_EVIDENCE_DIR;
if (evidence) mkdirSync(evidence, { recursive: true });
const PANE = panes.api;
const WAIT = { timeout: 10_000 } as const;
const PHONE = "**Start now on the phone:** install build 79 from [TestFlight](https://example.com/tf), then open Home, Practice. The monster is in the far right corner. Reply \"rush\" if it's fun, or tell me what's wrong.";
const LONG = "Start now on the phone: install build 79 from TestFlight, then open Home, Practice. The monster is in the far right corner. Reply \"rush\" if it's fun, or tell me what's wrong.";
const MAPS = "## Maps\n\n1. Make a lobby and pick the map.\n2. Reply \"maps\" if they're fine, or tell me what's wrong.\n\n| Check | Done | Phone |\n|---|---|---|\n| build | yes | ok |\n| lint | yes | ok |\n| push | no | - |";
const CELL = "[[yes]]";
const TWICE = "tell me what's wrong.";
const POINTER = "Start now on the … tell me what's wrong.";
const MARKED = "if they're fine, or [[tell me what's wrong.]]";

interface Lab { submits: { text: string; agent_only?: true }[]; compacted: boolean; source: string }
const lab = <T>(page: Page, read: (state: Lab) => T): Promise<T> => page.evaluate(`(${read.toString()})(window.pointerLab)`) as Promise<T>;
const frames = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

/** Selects `phrase` in the last reply that holds it. */
async function select(page: Page, phrase: string): Promise<void> {
  await page.evaluate((words) => {
    const turn = [...document.querySelectorAll(".chat-turn-agent")].filter((row) => (row.textContent ?? "").includes(words)).at(-1);
    if (!turn) throw new Error(`not in a reply: ${words}`);
    const walker = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    const at = nodes.map((node) => node.data).join("").indexOf(words);
    const point = (offset: number, start: boolean): [Text, number] => { let left = offset; for (const node of nodes) { if (start ? left < node.data.length : left <= node.data.length) return [node, left]; left -= node.data.length; } throw new Error("offset"); };
    const range = document.createRange();
    range.setStart(...point(at, true));
    range.setEnd(...point(at + words.length, false));
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
  }, phrase);
  await page.locator(".selection-offer").waitFor(WAIT);
  await frames(page);
}

async function comment(page: Page, phrase: string, text: string): Promise<void> {
  await select(page, phrase);
  await page.locator(".reply-comment-offer").click();
  const field = page.getByRole("textbox", { name: "Comment", exact: true });
  await field.fill(text);
  await field.press("Control+Enter");
  await page.locator(".reply-comment-form").waitFor({ state: "detached", ...WAIT });
}

async function sent(page: Page): Promise<string> {
  const before = await lab(page, (state) => state.submits.length);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.waitForFunction((count) => (window as unknown as { pointerLab: Lab }).pointerLab.submits.length > count, before, WAIT);
  const message = await lab(page, (state) => state.submits.at(-1)!);
  assert.equal(message.agent_only, true, "for an agent alone");
  return message.text;
}

try {
  await buildDemoApp(app);
  const index = join(app, "index.html");
  const html = readFileSync(index, "utf8");
  assert.match(html, /<script type="module"/);
  const say = (text: string, second: number) => ({ role: "assistant", ts: `2026-10-29T00:00:0${second}.000Z`, end_ts: `2026-10-29T00:00:0${second}.500Z`, parts: [{ kind: "text", phase: "final_answer", text }] });
  const ask = (text: string, second: number) => ({ role: "user", ts: `2026-10-29T00:00:0${second}.000Z`, parts: [{ kind: "text", text }] });
  const turns = [ask("What is next?", 0), say(PHONE, 1), ask("And after it?", 2), say(MAPS, 3)];
  const compacted = [{ role: "user", ts: "2026-10-29T00:00:05.000Z", parts: [{ kind: "compact", text: "They test the game." }] }];
  const gates = `<script>(() => {
    const demo = window.fetch;
    const lab = window.pointerLab = { submits: [], compacted: false, source: new URLSearchParams(location.search).get("source") ?? "claude-transcript" };
    const DemoSocket = window.WebSocket;
    const Socket = function (...args) {
      const socket = new DemoSocket(...args);
      const send = socket.send.bind(socket);
      socket.send = (raw) => { try { const message = JSON.parse(raw); if (message.type === "submit") lab.submits.push(message); } catch {} send(raw); };
      return socket;
    };
    Socket.prototype = DemoSocket.prototype;
    Object.setPrototypeOf(Socket, DemoSocket);
    window.WebSocket = Socket;
    window.fetch = (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.pathname !== "/api/pane/conversation" || url.searchParams.get("pane_id") !== ${JSON.stringify(PANE)}) return demo(input, init);
      return Promise.resolve(demo(input, init)).then(async (response) => {
        if (!response.ok) return response;
        const body = await response.json();
        if (Array.isArray(body.turns)) Object.assign(body, { source: lab.source, history_id: "pointer-history", turns: [...${JSON.stringify(turns)}, ...(lab.compacted ? ${JSON.stringify(compacted)} : [])] });
        delete body.activity;
        return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      });
    };
  })();</script>`;
  writeFileSync(index, html.replace(/<script type="module"/, () => `<script src="./demo-transport.js"></script>\n    ${gates}\n    <script type="module"`));

  const server = serveDemo(app);
  const url = `http://127.0.0.1:${server.port}/herdr-web-ui/demo/app/?pane=${encodeURIComponent(PANE)}`;
  try {
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
    try {
      for (const shape of [{ name: "desktop-1280", width: 1280, height: 800, mobile: false }, { name: "phone-390", width: 390, height: 844, mobile: true }]) {
        const open = async (source: string, run: (page: Page) => Promise<void>): Promise<void> => {
          const context = await browser.newContext({ viewport: { width: shape.width, height: shape.height }, locale: "en-US", hasTouch: shape.mobile, isMobile: shape.mobile, deviceScaleFactor: evidence ? 2 : 1 });
          try {
            await context.addInitScript((id) => {
              localStorage.setItem("ovis:settings", JSON.stringify({ language: "en", palette: "codex" }));
              localStorage.setItem(`ovis:view:${id}`, "chat");
            }, PANE);
            const page = await context.newPage();
            const errors: string[] = [];
            page.on("pageerror", (error) => errors.push(error.message));
            page.setDefaultTimeout(WAIT.timeout);
            await page.goto(`${url}&source=${source}`);
            await page.getByText("Make a lobby", { exact: false }).waitFor(WAIT);
            await page.locator(".chat-frame[data-pane-content]").waitFor({ state: "attached", ...WAIT });
            await appFaces(page);
            await frames(page);
            await run(page);
            assert.deepEqual(errors, [], `${shape.name}: no page errors`);
          } finally {
            await context.close();
          }
        };
        const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });

        await open("claude-transcript", async (page) => {
          await select(page, LONG);
          await page.locator(".selection-quote").click();
          await box(page).pressSequentially("I'll do this tonight.");
          await box(page).blur();
          await select(page, TWICE);
          await page.locator(".selection-quote").click();
          await frames(page);
          await box(page).press("End");
          await box(page).pressSequentially("How do I send a picture of it?");
          if (evidence) await page.screenshot({ path: join(evidence, `${shape.name}-quote.png`) });
          assert.equal(await sent(page), `> ${POINTER}\n\nI'll do this tonight.\n\n> ${MARKED}\n\nHow do I send a picture of it?`, `${shape.name}: Quote`);

          await comment(page, LONG, "Tonight.");
          await comment(page, TWICE, "With a picture?");
          await page.locator(".reply-comments-open").click();
          assert.deepEqual(await page.locator(".reply-comment-quote").allTextContents(), [LONG, TWICE], `${shape.name}: the list shows the whole quotes`);
          await page.keyboard.press("Escape");
          assert.equal(await sent(page), `> ${POINTER}\nTonight.\n\n> ${MARKED}\nWith a picture?`, `${shape.name}: Comment`);
          await page.locator(".reply-comments").waitFor({ state: "detached", ...WAIT });

          await page.evaluate(() => {
            const cell = [...document.querySelectorAll(".chat-turn-agent td")].filter((td) => td.textContent === "yes").at(-1)!;
            const range = document.createRange();
            range.selectNodeContents(cell.firstChild instanceof Element ? cell.firstChild : cell);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
          });
          await page.locator(".selection-quote").click();
          await frames(page);
          assert.equal(await box(page).inputValue(), `> lint ${CELL} ok\n\n`, `${shape.name}: the cells around a table's cell stand apart`);
          await box(page).fill("");

          await comment(page, LONG, "Tonight.");
          await box(page).fill("/compact");
          await box(page).press("Escape");
          const commands = await lab(page, (state) => state.submits.length);
          await page.getByRole("button", { name: "Send message", exact: true }).click();
          await page.waitForFunction((count) => (window as unknown as { pointerLab: Lab }).pointerLab.submits.length > count, commands, WAIT);
          await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.value === "", undefined, WAIT);
          assert.equal(await sent(page), `> ${LONG}\nTonight.`, `${shape.name}: a comment sent while /compact runs goes with the whole quote`);
          await page.locator(".reply-comments").waitFor({ state: "detached", ...WAIT });

          await comment(page, LONG, "Tonight.");
          await page.evaluate(() => { (window as unknown as { pointerLab: Lab }).pointerLab.compacted = true; });
          await page.getByText("Conversation compacted", { exact: false }).waitFor({ timeout: 30_000 });
          await frames(page);
          assert.equal(await sent(page), `> ${LONG}\nTonight.`, `${shape.name}: a comment from before a compaction goes with the whole quote`);
          await page.locator(".reply-comments").waitFor({ state: "detached", ...WAIT });
          await select(page, LONG);
          await page.locator(".selection-quote").click();
          await frames(page);
          assert.equal(await box(page).inputValue(), `> ${LONG}\n\n`, `${shape.name}: a reply from before a compaction is quoted whole`);
        });
        await open("codex-transcript", async (page) => {
          await select(page, LONG);
          await page.locator(".selection-quote").click();
          await frames(page);
          assert.equal(await box(page).inputValue(), `> ${LONG}\n\n`, `${shape.name}: Codex gets the whole quote`);
        });
        console.log(`PASS ${shape.name}`);
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.stop(true);
  }
} finally {
  rmSync(app, { recursive: true, force: true });
}
