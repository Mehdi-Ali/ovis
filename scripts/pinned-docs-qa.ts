/**
 * Docs pinned to a chat (local patch), in a real browser on an isolated herdr: the chip row above
 * the transcript at desktop and phone widths, a chip opening the rendered file, and unpinning from
 * the row and from the file viewer. Run it as
 * `bun run check run --build bun scripts/pinned-docs-qa.ts`; UI_EVIDENCE_DIR keeps screenshots.
 */
import "./test-herdr.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "../server/index.ts";
import { herdrRpc, workspaceClose, workspaceCreate } from "../server/herdr/client.ts";
import type { PinnedDocsResponse } from "../shared/pinned-docs.ts";
import { chromePath } from "./chrome-path.ts";

const root = mkdtempSync(join(tmpdir(), "herdr-pinned-docs-"));
const plan = join(root, "device-test-plan.md");
const handoff = join(root, "HANDOFF.md");
writeFileSync(plan, "# Device test plan\n\nRun these on the phone.\n\n1. Install the build\n2. Open the treasure map\n\n## Expected\n\nThe ring shows **gold**.\n");
writeFileSync(handoff, "# Hand-off to the next session, with a title long enough that its chip must cut it short\n\nState of the work.\n");

let workspace: string | undefined;
let server: ReturnType<typeof createServer> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const created = await workspaceCreate({ cwd: root, label: "ovis-test-pinned-docs" });
  workspace = created.workspace.workspace_id;
  const pane = created.root_pane.pane_id;
  await herdrRpc("pane.report_agent", { pane_id: pane, source: "manual", agent: "claude", state: "idle" });
  server = createServer({ port: 0, hostname: "127.0.0.1", token: "", stateDir: join(root, "state"), tailscaleOwner: null });
  const origin = `http://127.0.0.1:${server.port}`;
  const api = async (method: string, path: string, body?: unknown): Promise<PinnedDocsResponse> => {
    const response = await fetch(`${origin}${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    assert.equal(response.status, 200, `${method} ${path}: ${await response.clone().text()}`);
    return await response.json() as PinnedDocsResponse;
  };
  const pinBoth = async (): Promise<void> => {
    await api("POST", "/api/pinned-docs", { pane, path: plan });
    await api("POST", "/api/pinned-docs", { pane, path: handoff });
  };
  const held = async (): Promise<string[]> => (await api("GET", `/api/pinned-docs?pane=${encodeURIComponent(pane)}`)).pins.map((pin) => pin.title);

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ["--no-sandbox"] });
  const shot = async (page: Page, name: string): Promise<void> => {
    const dir = process.env["UI_EVIDENCE_DIR"];
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
  };

  for (const phone of [false, true]) {
    await pinBoth();
    const width = phone ? 390 : 1280;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 800 }, locale: "en-US", ...(phone ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((paneId) => localStorage.setItem(`ovis:view:${paneId}`, "chat"), pane);
    await page.goto(`${origin}/?pane=${encodeURIComponent(pane)}`);

    const row = page.locator(".pinned-docs");
    await row.waitFor();
    const chips = row.locator(".pinned-doc");
    assert.equal(await chips.count(), 2);
    assert.equal(await chips.first().locator(".pinned-doc-title").innerText(), "Device test plan");
    await shot(page, `pinned-docs-${width}-row`);

    // one line, inside the page, and nothing lies over it: the phone's header covers the top of the chat
    const box = (await row.boundingBox())!;
    assert.ok(box.height <= 52, `the row is one line (${box.height}px)`);
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `the row fits the page (${box.x}, ${box.width})`);
    const open = chips.first().locator(".pinned-doc-open");
    const onTop = await open.evaluate((button) => {
      const at = button.getBoundingClientRect();
      const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      return hit !== null && button.contains(hit);
    });
    assert.ok(onTop, "the first chip is not covered");
    // where a header lies over the chat (--header-over), the row stays at the top of the chat's box and the
    // transcript starts at the row: no gap above the row, nothing of the transcript above it
    const stacked = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>(".app")!;
      app.style.setProperty("--header-over", "48px");
      const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top;
      const rowBox = document.querySelector(".pinned-docs")!.getBoundingClientRect();
      const measured = { gap: rowBox.top - top(".chat-frame"), under: top(".chat-frame-body .chat-view, .chat-frame-body [role=log]") - rowBox.bottom };
      app.style.removeProperty("--header-over");
      return measured;
    });
    assert.ok(Math.abs(stacked.gap) < 1, `no gap above the row under a header that overlays the chat (${stacked.gap}px)`);
    assert.ok(Math.abs(stacked.under) < 1, `the transcript starts at the row (${stacked.under}px)`);
    // the long title is cut, not wrapped, and the list scrolls sideways when it must
    const second = (await chips.nth(1).boundingBox())!;
    assert.ok(second.height <= box.height, "a long title stays on one line");

    // one tap opens the file, rendered
    await open.click();
    const viewer = page.locator(".file-viewer");
    await viewer.waitFor();
    await viewer.getByText("gold").waitFor();
    await shot(page, `pinned-docs-${width}-open`);
    // the viewer shifts a document's heading levels under its own title: the level is not checked
    await viewer.getByRole("heading", { name: "Device test plan" }).waitFor();

    // the viewer unpins the file it shows: a button on a wide screen, the More menu on a phone
    const direct = viewer.getByRole("button", { name: "Unpin from this chat" });
    if (await direct.isVisible()) await direct.click();
    else {
      await viewer.getByRole("button", { name: "More" }).click();
      await viewer.getByRole("menuitem", { name: "Unpin from this chat" }).click();
    }
    await page.waitForFunction(() => document.querySelectorAll(".pinned-docs .pinned-doc").length === 1);
    assert.deepEqual(await held(), ["Hand-off to the next session, with a title long enough that its chip must cut it short"]);
    await viewer.getByRole("button", { name: "Close file" }).click();
    await viewer.waitFor({ state: "detached" });

    // the row's own unpin; with the last pin gone the row goes too
    await row.getByRole("button", { name: /^Unpin Hand-off/ }).click();
    await row.waitFor({ state: "detached" });
    assert.deepEqual(await held(), []);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log("PASS pinned docs: the chip row, a chip opening its rendered file, and unpinning from the viewer and the row, at 1280 and 390");
} finally {
  const errors: unknown[] = [];
  try { await browser?.close(); } catch (error) { errors.push(error); }
  try { server?.stop(); } catch (error) { errors.push(error); }
  try { if (workspace) await workspaceClose(workspace); } catch (error) { errors.push(error); }
  try { rmSync(root, { recursive: true, force: true }); } catch (error) { errors.push(error); }
  if (errors.length) { console.error(new AggregateError(errors, "pinned docs QA cleanup failed")); process.exitCode = 1; }
}
