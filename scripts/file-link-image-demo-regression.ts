import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import panes from "../site/demo/fixtures/panes.json";
import { buildDemoApp } from "./demo-build.ts";
import { chromePath } from "./chrome-path.ts";
import { DEMO_PREFIX, serveDemo } from "./demo-server.ts";

// A picture behind a file:/// link in a reply opens in the zoom viewer, in the whole app, whether files
// open as popups or beside the pane. Demo fixtures only: no herdr session is opened.
const app = mkdtempSync(join(tmpdir(), "ovis-file-link-image-demo-"));
const evidence = process.env.UI_EVIDENCE_DIR;
const PANE = panes.omp;
const LINK = "file:///C:/work/shots/print.jpg";
const OVERRIDE = `<script>(${((pane: string, link: string) => {
  const demoFetch = window.fetch;
  const turns = [
    { role: "user", ts: "2026-10-31T10:00:00.000Z", parts: [{ kind: "text", text: "Show it" }] },
    { role: "assistant", ts: "2026-10-31T10:00:05.000Z", parts: [{ kind: "text", text: `The picture:\n\n${link}\n\nDone.` }] },
  ];
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.pathname === "/api/pane/conversation" && url.searchParams.get("pane_id") === pane) {
      return Response.json({ source: "claude-transcript", history_id: "file-link-image", cursor: null, turns: url.searchParams.has("before") ? [] : turns });
    }
    if (url.pathname.endsWith("/fs/stat")) {
      const path = url.searchParams.get("path") ?? "";
      return Response.json({ path, name: path.split("/").pop(), kind: "image", mime: "image/svg+xml", size: 2048, modified: "2026-01-01T00:00:00.000Z" });
    }
    return demoFetch(input, init);
  };
}).toString()})(${JSON.stringify(PANE)}, ${JSON.stringify(LINK)});</script>`;

try {
  await buildDemoApp(app);
  const index = join(app, "index.html");
  writeFileSync(index, readFileSync(index, "utf8").replace(/<script type="module"/, () => `<script src="./demo-transport.js"></script>${OVERRIDE}\n    <script type="module"`));
  const server = serveDemo(app);
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  try {
    if (evidence) mkdirSync(evidence, { recursive: true });
    for (const { width, fileOpen } of [{ width: 390, fileOpen: "popup" }, { width: 1280, fileOpen: "popup" }, { width: 1280, fileOpen: "panel" }]) {
      const label = `${width}px, files open as ${fileOpen}`;
      const touch = width < 600;
      const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: touch, hasTouch: touch, locale: "en-US" });
      try {
        await context.addInitScript(([settings, pane]) => {
          localStorage.setItem("ovis:settings", settings!);
          localStorage.setItem(`ovis:view:${pane}`, "chat");
        }, [JSON.stringify({ language: "en", alertsOn: false, fileOpen }), PANE]);
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route("**/api/fs/file**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="teal"/></svg>' }));
        await page.goto(new URL(`${DEMO_PREFIX}?pane=${encodeURIComponent(PANE)}`, server.url).href);
        const link = page.locator(`[data-layout-pane=${JSON.stringify(PANE)}].is-current .markdown-file`, { hasText: "print.jpg" });
        await link.waitFor();
        const viewer = page.getByRole("dialog", { name: "Image viewer", exact: true });
        const open = async (): Promise<void> => {
          await (touch ? link.tap() : link.click());
          await page.locator(".image-lightbox-canvas img, .file-viewer-media").first().waitFor();
          if (evidence) await page.screenshot({ path: join(evidence, `file-link-image-${width}-${fileOpen}.png`) });
          assert.equal(await viewer.count(), 1, `${label}: the zoom viewer opens`);
          assert.equal(await page.locator(".file-viewer").count(), 0, `${label}: and no plain preview`);
        };
        await open();
        await viewer.getByRole("button", { name: "Close", exact: true }).click();
        await viewer.waitFor({ state: "detached" });
        await link.waitFor();
        await open();
        await page.goBack();
        await viewer.waitFor({ state: "detached" });
        await link.waitFor();
        assert.deepEqual(errors, [], label);
        console.log(`PASS ${label}: a picture's file link opens the zoom viewer; Close and Back each return to the chat`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); void server.stop(true); }
} finally { rmSync(app, { recursive: true, force: true }); }
