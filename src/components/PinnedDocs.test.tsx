import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { PinnedDoc } from "../../shared/pinned-docs.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { PinnedDocsRow, type PinnedDocsRowProps } from "./PinnedDocs.tsx";

const pin = (path: string, title: string): PinnedDoc => ({ pane: "w1:p1", path, title, pinned_at: "2026-12-10T10:00:00.000Z" });
const PINS = [pin("D:\\logbook\\_Docs\\device-test-plan.md", "Device test plan"), pin("D:\\logbook\\HANDOFF.md", "Hand-off <M4>")];

const render = (props: Partial<PinnedDocsRowProps> = {}): string => {
  const saved = Object.getOwnPropertyDescriptor(navigator, "languages");
  Object.defineProperty(navigator, "languages", { configurable: true, value: ["en"] });
  try {
    return renderToStaticMarkup(<SettingsProvider><PinnedDocsRow pins={PINS} onOpen={() => {}} onUnpin={() => {}} {...props} /></SettingsProvider>);
  } finally {
    if (saved) Object.defineProperty(navigator, "languages", saved);
  }
};
const count = (html: string, part: string): number => html.split(part).length - 1;

describe("PinnedDocsRow", () => {
  it("draws nothing for a chat with no pins", () => {
    expect(render({ pins: [] })).toBe("");
  });

  it("draws one chip per doc, in order, under a name a screen reader says", () => {
    const html = render();
    expect(html).toContain('aria-label="Pinned docs"');
    expect(count(html, 'class="pinned-doc"')).toBe(2);
    expect(html.indexOf("Device test plan")).toBeLessThan(html.indexOf("Hand-off &lt;M4&gt;"));
  });

  it("opens a doc with one button that says where the file is", () => {
    const html = render();
    expect(count(html, 'class="pinned-doc-open"')).toBe(2);
    expect(html).toContain('title="D:\\logbook\\_Docs\\device-test-plan.md"');
  });

  it("unpins with a button named after the doc", () => {
    const html = render();
    expect(html).toContain('aria-label="Unpin Device test plan"');
    expect(count(html, 'class="pinned-doc-unpin"')).toBe(2);
  });

  it("offers no unpin where the chat cannot be changed", () => {
    expect(render({ onUnpin: null })).not.toContain("pinned-doc-unpin");
  });

  it("cannot open a doc where nothing opens files", () => {
    expect(count(render({ onOpen: null }), "disabled")).toBe(2);
  });
});
