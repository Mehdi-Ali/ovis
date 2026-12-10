import { describe, expect, it } from "bun:test";
import type { ConductorDashboardResponse, ConductorDocument, ConductorPane, ConductorSession, ConductorUsage, MergedQuestion } from "../../shared/conductor-dashboard.ts";
import { agoLabel, kTokens, questionBuckets, resourceAlert, sessionTone, sortSessions } from "./conductorDashboard.ts";

const question = (id: string, status: MergedQuestion["status"]): MergedQuestion => ({ id, text: `Question ${id}`, options: [], recommended: null, status, pick: null, blocks: null, askedAt: null, relayedAt: null, unknown: false });
const session = (title: string, extra: Partial<ConductorSession> = {}): ConductorSession => ({
  title, managed: true, parked: null, live: null, herdr: null, head: null, state: null, stateNote: null, stateErrors: [], warnings: [], progress: null, questions: [], ...extra,
});
const live = (id: string, status = "idle"): NonNullable<ConductorSession["live"]> => ({ sessionId: id, cwd: "C:/w", status, ctx: 1000, line: 300000, pct: 1, model: "Opus", ttl: "1h", idleMin: 1, cacheLeftMin: 30, lastTurnAt: "2026-12-10T10:00:00Z" });
const pane = (id: string, extra: Partial<ConductorPane> = {}): ConductorPane => ({ pane_id: id, agent_status: "idle", waiting: false, waiting_kind: null, ...extra });
const usage = (five: number, week = 10): ConductorUsage => ({ five_hour: { used_percent: five, resets_at: null }, week: { used_percent: week, resets_at: null }, checked_at: null, problem: null });
const document = (sessions: ConductorSession[], extra: Partial<ConductorDocument> = {}): ConductorDocument => ({
  schema: 1, generatedAt: "2026-12-10T10:00:00Z",
  sources: { sessions: { at: "x" }, herdr: { at: "x" }, gpu: { at: "x" }, system: { at: "x" }, conductor: { at: "x" } },
  conductor: { updated: "x", limits: { fiveHourStop: 85, weekStop: 97 }, holds: [], assets: [], pins: [] },
  sessions, resources: { gpu: { error: "none" }, ram: { error: "none" }, editors: { error: "none" } }, ...extra,
});
const response = (sessions: ConductorSession[], panes: Record<string, ConductorPane> = {}, extra: Partial<ConductorDocument> = {}, use: ConductorUsage = usage(10)): ConductorDashboardResponse =>
  ({ configured: true, fetched_at: "x", dashboard: document(sessions, extra), error: null, panes, usage: use });

describe("session tone", () => {
  it("a waiting pane is red even when parked", () => {
    const parked = session("Auth", { parked: "parked", live: live("s1") });
    expect(sessionTone(parked, { s1: pane("p1", { waiting: true, waiting_kind: "permission" }) })).toBe("waiting");
  });

  it("an asked question is red without a pane", () => {
    expect(sessionTone(session("Auth", { questions: [question("q1", "asked")] }), {})).toBe("waiting");
  });

  it("busy is working, the rest idle", () => {
    expect(sessionTone(session("A", { live: live("s1", "busy") }), {})).toBe("working");
    expect(sessionTone(session("B", { live: live("s2") }), { s2: pane("p2", { agent_status: "working" }) })).toBe("working");
    expect(sessionTone(session("C", { live: live("s3") }), { s3: pane("p3") })).toBe("idle");
    expect(sessionTone(session("D"), {})).toBe("idle");
  });

  it("sorts waiting, working, rest", () => {
    const sessions = [session("Zed", { live: live("z") }), session("Bee", { live: live("b", "busy") }), session("Ant", { live: live("a") }), session("Yak", { questions: [question("q", "asked")] }), session("Cow", { live: live("c", "busy") })];
    expect(sortSessions(sessions, {}).map((one) => one.title)).toEqual(["Yak", "Bee", "Cow", "Ant", "Zed"]);
  });
});

describe("question buckets", () => {
  it("buckets questions", () => {
    const all = response([session("S", { questions: [question("a", "asked"), question("o", "open"), question("s", "sent"), question("p", "picked"), question("r", "relayed")] })]);
    const buckets = questionBuckets(all);
    expect(buckets.waitingNow.map((item) => item.question?.id)).toEqual(["a"]);
    expect(buckets.open.map((item) => item.question?.id)).toEqual(["o", "s"]);
    expect(buckets.unrelayed.map((item) => item.question?.id)).toEqual(["p"]);
  });

  it("a waiting pane with no asked question still counts", () => {
    const buckets = questionBuckets(response([session("S", { live: live("s1") })], { s1: pane("p1", { waiting: true, waiting_kind: "permission" }) }));
    expect(buckets.waitingNow.length).toBe(1);
    expect(buckets.waitingNow[0]!.question).toBeNull();
    expect(buckets.waitingNow[0]!.kind).toBe("permission");
  });

  it("latest five decisions", () => {
    const decisions = Array.from({ length: 7 }, (_, index) => ({ id: `d${index + 1}`, text: `Decision ${index + 1}` }));
    const state = { schema: 1, updated: "x", session: { title: "S", worktree: "w", branch: "b", relayLine: 300000, plan: "p" }, milestones: [], current: null, previous: "", next: [], blockers: [], questions: [], decisions, depends: [] };
    const buckets = questionBuckets(response([session("S", { state })]));
    expect(buckets.decisions.map((decision) => decision.id)).toEqual(["d7", "d6", "d5", "d4", "d3"]);
  });
});

describe("resource alert", () => {
  it("alerts within 5 points of a stop line", () => {
    expect(resourceAlert(response([], {}, {}, usage(81)))).toBe(true);
    expect(resourceAlert(response([], {}, {}, usage(79)))).toBe(false);
    expect(resourceAlert(response([], {}, {}, usage(10, 93)))).toBe(true);
  });

  it("alerts when the GPU is over 90 %", () => {
    const gpu = (usedMb: number) => ({ resources: { ...document([]).resources, gpu: { usedMb, totalMb: 8192, utilPct: 50, apps: [] } } });
    expect(resourceAlert(response([], {}, gpu(7400)))).toBe(true);
    expect(resourceAlert(response([], {}, gpu(4000)))).toBe(false);
  });
});

describe("labels", () => {
  it("ago label", () => {
    expect(agoLabel(12000)).toEqual({ n: 12, unit: "s" });
    expect(agoLabel(180000)).toEqual({ n: 3, unit: "min" });
    expect(agoLabel(7_300_000)).toEqual({ n: 2, unit: "h" });
    expect(kTokens(242000)).toBe("242k");
    expect(kTokens(null)).toBe("–");
    expect(kTokens(Number.NaN)).toBe("–");
  });
});
