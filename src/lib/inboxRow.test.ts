import { describe, expect, it } from "bun:test";
import type { SidebarAgent } from "../../shared/agent-roster.ts";
import type { HerdrPane, TabInfo, WorkspaceInfo } from "../../shared/protocol.ts";
import { inboxPlaceLine, inboxRowLine, inboxSessionName } from "./inboxRow.ts";

const t = (text: string): string => text;
const workspace = (label: string): WorkspaceInfo => ({ workspace_id: "w1", label, number: 1, focused: false, pane_count: 1, tab_count: 1, active_tab_id: "t1", agent_status: "idle" });
const tab = (label: string, number = 1): TabInfo => ({ tab_id: "t1", workspace_id: "w1", label, number, focused: false, pane_count: 1, agent_status: "idle" });
const entry = (over: { tab: TabInfo | null; title?: string | null; workspace?: string }): SidebarAgent => ({
  pane: { pane_id: "p1", title: over.title ?? null } as HerdrPane,
  workspace: workspace(over.workspace ?? "api"), tab: over.tab, agent: null, canonicalAgent: "claude", agentLabel: null,
});

describe("inbox session line", () => {
  it("names the session by its tab", () => {
    expect(inboxSessionName(entry({ tab: tab("refactor") }))).toBe("refactor");
  });

  it("falls back to the pane title when the tab is only numbered or missing", () => {
    expect(inboxSessionName(entry({ tab: null, title: "fix bug" }))).toBe("fix bug");
    expect(inboxSessionName(entry({ tab: tab("1"), title: "fix bug" }))).toBe("fix bug");
  });

  it("falls back to the workspace label, never undefined", () => {
    expect(inboxSessionName(entry({ tab: null, title: "  ", workspace: "api" }))).toBe("api");
    expect(inboxSessionName(entry({ tab: null, workspace: "" }))).toBe("");
  });

  it("joins the PC and the session, the PC alone when the session is empty", () => {
    expect(inboxPlaceLine("Udell", "refactor")).toBe("Udell · refactor");
    expect(inboxPlaceLine("Udell", "")).toBe("Udell");
  });

  it("leaves the PC to the place line", () => {
    expect(inboxRowLine({ online: true, group: "idle", words: null, failed: false }, t)).toBe("Ready");
    expect(inboxRowLine({ online: true, group: "working", words: "Reading", failed: false }, t)).toBe("Reading");
    expect(inboxRowLine({ online: false, group: "idle", words: "x" }, t)).toBe("Offline");
  });
});
