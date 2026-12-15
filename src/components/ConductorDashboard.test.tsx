import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { ConductorDashboardResponse, ConductorDocument, ConductorPane, ConductorSession, ConductorUsage, MergedQuestion, StateJson } from "../../shared/conductor-dashboard.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { ConductorDashboard, type ConductorDashboardProps } from "./ConductorDashboard.tsx";

const NOW = Date.parse("2026-12-10T10:00:00Z");
const question = (id: string, status: MergedQuestion["status"], extra: Partial<MergedQuestion> = {}): MergedQuestion => ({ id, text: `Text of ${id}`, options: [], recommended: null, status, pick: null, blocks: null, askedAt: null, relayedAt: null, unknown: false, ...extra });
const live = (id: string, status: string, extra: Partial<NonNullable<ConductorSession["live"]>> = {}): NonNullable<ConductorSession["live"]> =>
  ({ sessionId: id, cwd: "C:/w", status, ctx: 242000, line: 300000, pct: 80, model: "Opus", ttl: "1h", idleMin: 1, cacheLeftMin: 58, lastTurnAt: "2026-12-10T09:59:00Z", ...extra });
const state: StateJson = {
  schema: 1, updated: "2026-12-10T09:00:00Z", session: { title: "Treasure", worktree: "C:/w", branch: "b", relayLine: 300000, plan: "plan.md" },
  milestones: [], current: { milestone: "M3", step: 3, inFlight: "running the suite", retriesSpent: 0 }, previous: "Throw aim done", next: ["Treasure HUD"],
  blockers: [{ what: "cook list", on: "owner" }], questions: [], decisions: [{ id: "d1", text: "own ring" }], depends: [{ on: "EOS", what: "HUD commit", direction: "we-wait" }],
};
const progress = (step: number, steps: number, stepPct: number): NonNullable<ConductorSession["progress"]> => ({ milestoneId: "M3", milestoneTitle: "Treasure map", step, steps, stepPct, planDone: 13, planTotal: 15 });
const session = (title: string, extra: Partial<ConductorSession> = {}): ConductorSession => ({
  title, managed: true, parked: null, live: null, herdr: null, head: "a3896c24", state: null, stateNote: null, stateErrors: [], warnings: [], progress: null, questions: [], ...extra,
});
const sessions: ConductorSession[] = [
  session("Zeta working", { live: live("s2", "busy"), state: null, stateNote: "no work state", progress: null }),
  session("Treasure", { live: live("s1", "idle"), herdr: { paneId: "p1", agentStatus: "idle", workspaceId: "w", tabId: "t" }, state, progress: progress(3, 4, 50), questions: [question("q1", "asked", { recommended: "yes", options: ["yes", "no"] })] }),
  session("Auth", { parked: "waits for the EOS HUD commit", live: live("s3", "idle", { cacheLeftMin: 0 }) }),
  session("Broken", { live: live("s4", "idle"), stateNote: "state.json invalid", stateErrors: ["milestones: required"] }),
  session("Stale", { live: live("s5", "idle"), stateNote: "may be stale", progress: progress(1, 2, 50) }),
  session("Ghost", { live: null, stateNote: "no work state" }),
];
const pane = (id: string, extra: Partial<ConductorPane> = {}): ConductorPane => ({ pane_id: id, agent_status: "idle", waiting: false, waiting_kind: null, ...extra });
const usage: ConductorUsage = { five_hour: { used_percent: 41, resets_at: null }, week: { used_percent: 20, resets_at: null }, checked_at: null, problem: null };
const doc = (list: ConductorSession[], extra: Partial<ConductorDocument> = {}): ConductorDocument => ({
  schema: 1, generatedAt: "2026-12-10T10:00:00Z",
  sources: { sessions: { at: "x" }, herdr: { at: "x" }, gpu: { at: "x" }, system: { at: "x" }, conductor: { at: "x" } },
  conductor: { updated: "x", limits: { fiveHourStop: 85, weekStop: 97 }, holds: [], assets: [], pins: [] },
  sessions: list, resources: { gpu: { usedMb: 3000, totalMb: 8192, utilPct: 10, apps: [] }, ram: { freeMb: 31000, totalMb: 64000 }, editors: [] }, ...extra,
});
const response = (extra: Partial<Extract<ConductorDashboardResponse, { configured: true }>> = {}, document: ConductorDocument | null = doc(sessions)): ConductorDashboardResponse =>
  ({ configured: true, fetched_at: "x", dashboard: document, error: null, panes: { s1: pane("p1", { waiting: true, waiting_kind: "question" }), s2: pane("p2", { agent_status: "working" }) }, usage, ...extra });

const render = (props: Partial<ConductorDashboardProps> = {}): string => {
  const saved = Object.getOwnPropertyDescriptor(navigator, "languages");
  Object.defineProperty(navigator, "languages", { configurable: true, value: ["en"] });
  try {
    return renderToStaticMarkup(
      <SettingsProvider>
        <ConductorDashboard data={response()} error={null} loadedAt={NOW - 12000} now={NOW} wide={false} onRefresh={() => {}} onLeave={() => {}} onOpen={() => {}} {...props} />
      </SettingsProvider>,
    );
  } finally {
    if (saved) Object.defineProperty(navigator, "languages", saved);
    else Reflect.deleteProperty(navigator, "languages");
  }
};

const allRows = (html: string): string[] => html.match(/<li><button(?:(?!<\/button>)[\s\S])*<\/button><\/li>/g) ?? [];
const rowOf = (html: string, title: string): string => allRows(html).find((row) => row.includes(`conductor-title">${title}</span>`)) ?? "";
const rowText = (row: string): string => row.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

describe("ConductorDashboard", () => {
  it("lists sessions, waiting first", () => {
    const html = render();
    expect(html.indexOf("Treasure")).toBeGreaterThan(-1);
    expect(html.indexOf("Treasure")).toBeLessThan(html.indexOf("Zeta working"));
    expect(html.indexOf("Zeta working")).toBeLessThan(html.indexOf("Auth"));
  });

  it("keeps the state notes off the rows", () => {
    const rows = allRows(render());
    expect(rows.length).toBe(sessions.length);
    for (const row of rows) {
      expect(rowText(row)).not.toContain("may be stale");
      expect(rowText(row)).not.toContain("no work state");
      expect(rowText(row)).not.toContain("state.json invalid");
    }
    expect(rowText(rowOf(render(), "Ghost"))).toContain("not running");
  });

  it("shows the state notes on the detail screen", () => {
    expect(render({ wide: true, start: { selected: "Broken" } })).toContain("state.json invalid");
    expect(render({ wide: true, start: { selected: "Ghost" } })).toContain("no work state");
    expect(render({ wide: true, start: { selected: "Stale" } })).toContain("may be stale");
  });

  it("shows the milestone and its fraction without a word step or the plan code", () => {
    const text = rowText(rowOf(render(), "Treasure"));
    expect(text).toContain("Treasure map · 3/4");
    expect(text).not.toContain("step");
    expect(text).not.toContain("M3");
  });

  it("names the cache only when it is cold", () => {
    const html = render();
    const warm = rowText(rowOf(html, "Treasure"));
    expect(warm).toContain("242k · 58m");
    expect(warm).not.toContain("cache");
    const cold = rowOf(html, "Auth");
    expect(rowText(cold)).toContain("242k · cache cold");
    expect(cold).toContain('<span class="conductor-cold">cache cold</span>');
  });

  it("puts the parked text on line 2 and the word parked on the mark", () => {
    const html = render();
    const row = rowOf(html, "Auth");
    expect(row).toMatch(/<span class="conductor-tone-label">parked<\/span>/);
    expect(row).toContain('<span class="conductor-sub conductor-line"><span class="conductor-ellipsis">waits for the EOS HUD commit</span></span>');
    expect(render({ wide: true, start: { selected: "Auth" } })).toMatch(/conductor-detail[\s\S]*conductor-muted conductor-wrap">waits for the EOS HUD commit</);
  });

  it("shows step and percent", () => {
    const row = rowOf(render(), "Treasure");
    expect(row).toContain("3/4");
    expect(row).toContain("50%");
    expect(row).toContain("242k");
    const empty = render({ data: response({}, doc([session("Fresh", { live: live("s9", "idle", { ctx: null, line: null, pct: null, model: null, ttl: null, idleMin: null, cacheLeftMin: null, lastTurnAt: null }) })])) });
    expect(empty).toContain("Fresh");
    expect(empty).not.toMatch(/null|NaN/);
    expect(empty).toContain("–");
  });

  it("badges the Questions tab with the waiting count", () => {
    expect(render()).toMatch(/Questions<\/span><span class="conductor-badge">1<\/span>/);
  });

  it("badges Resources with !", () => {
    const high: ConductorUsage = { five_hour: { used_percent: 82, resets_at: null }, week: null, checked_at: null, problem: null };
    expect(render({ data: response({ usage: high }) })).toMatch(/Resources<\/span><span class="conductor-badge">!<\/span>/);
    expect(render()).not.toMatch(/Resources<\/span><span class="conductor-badge">/);
  });

  it("not configured", () => {
    const html = render({ data: { configured: false } });
    expect(html).toContain("Conductor dashboard is not configured on this PC");
    expect(html).not.toContain("conductor-tabs");
  });

  it("collector error keeps usage", () => {
    const html = render({ data: response({ error: "collector exited 1" }, null), start: { tab: "resources" } });
    expect(html).toContain("collector exited 1");
    expect(html).toMatch(/role="meter" aria-label="5-hour limit"[^>]*aria-valuenow="41"/);
  });

  it("unknown question", () => {
    const lost = session("Lost", { live: live("s8", "idle"), questions: [question("q-gone", "asked", { text: null, unknown: true })] });
    const html = render({ data: response({}, doc([lost])), start: { tab: "questions" } });
    expect(html).toContain("unknown question");
    expect(html).toContain("<code>q-gone</code>");
  });

  it("long titles truncate on one line", () => {
    const long = "A".repeat(80);
    expect(render({ data: response({}, doc([session(long)])) })).toContain(`<span class="conductor-title">${long}</span>`);
  });

  it("Open in Ovis is disabled without a pane", () => {
    const html = render({ wide: true, start: { selected: "Ghost" } });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Open in Ovis<\/button>/);
    expect(html).toContain("This session has no pane to open");
    expect(render({ wide: true, start: { selected: "Treasure" } })).not.toMatch(/disabled=""[^>]*>Open in Ovis/);
  });

  it("every state has a written label", () => {
    const html = render();
    const marks = [...html.matchAll(/<span class="conductor-dot is-(\w+)" aria-hidden="true"><\/span><span class="conductor-tone-label">([^<]+)<\/span>/g)];
    expect(marks.length).toBe(sessions.length);
    expect(marks.map((mark) => mark[2])).toEqual(["waits on you", "working", "parked", "idle", "idle", "idle"]);
  });
});
