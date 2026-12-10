import { useCallback, useEffect, useState } from "react";
import type { ConductorDashboardResponse, ConductorPane, ConductorSession, MergedQuestion } from "../../shared/conductor-dashboard.ts";
import { fetchConductorDashboard } from "./api.ts";
import { usePageVisible } from "./visibility.ts";

// Fork code, local patch: Conductor dashboard. Read-only: nothing here writes anywhere.
export const CONDUCTOR_POLL_MS = 15000;
export const CONDUCTOR_ASK_TIMEOUT_MS = 10_000;
/** how close to a stop line (points) the plan meters raise the Resources alert */
export const STOP_MARGIN = 5;
/** the GPU's used share above which the Resources alert is raised */
export const GPU_ALERT = 0.9;

type Panes = Record<string, ConductorPane>;
export type Tone = "waiting" | "working" | "idle";
export interface Item { session: string; question: MergedQuestion | null; kind: "question" | "permission" | null }
export interface Decision { session: string; id: string; text: string }

export interface ConductorDashboardState {
  data: ConductorDashboardResponse | null;
  error: string | null;
  loadedAt: number | null;
  refresh(): void;
}

export function useConductorDashboard(enabled: boolean): ConductorDashboardState {
  const [state, setState] = useState<{ data: ConductorDashboardResponse | null; error: string | null; loadedAt: number | null }>({ data: null, error: null, loadedAt: null });
  const [round, setRound] = useState(0);
  const visible = usePageVisible();
  useEffect(() => {
    if (!enabled || !visible) return;
    const abort = new AbortController();
    let timer: number | undefined;
    const load = async (): Promise<void> => {
      try {
        const data = await fetchConductorDashboard(AbortSignal.any([abort.signal, AbortSignal.timeout(CONDUCTOR_ASK_TIMEOUT_MS)]));
        if (abort.signal.aborted) return;
        setState({ data, error: null, loadedAt: Date.now() });
      } catch (error) {
        if (abort.signal.aborted) return;
        setState((last) => ({ ...last, error: error instanceof Error ? error.message : String(error) }));
      }
      timer = window.setTimeout(() => void load(), CONDUCTOR_POLL_MS);
    };
    void load();
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [enabled, visible, round]);
  const refresh = useCallback((): void => setRound((last) => last + 1), []);
  return { ...state, refresh };
}

/** the pane a session runs in: by its session id, else by the pane herdr says it holds */
export function paneOf(session: ConductorSession, panes: Panes): ConductorPane | null {
  const byId = session.live === null ? undefined : panes[session.live.sessionId];
  if (byId !== undefined) return byId;
  const held = session.herdr?.paneId;
  return held === undefined ? null : Object.values(panes).find((pane) => pane.pane_id === held) ?? null;
}

export function sessionTone(session: ConductorSession, panes: Panes): Tone {
  const pane = paneOf(session, panes);
  if (pane?.waiting === true || session.questions.some((question) => question.status === "asked")) return "waiting";
  if (session.live?.status === "busy" || pane?.agent_status === "working") return "working";
  return "idle";
}

const ORDER: Record<Tone, number> = { waiting: 0, working: 1, idle: 2 };

export function sortSessions(sessions: readonly ConductorSession[], panes: Panes): ConductorSession[] {
  return sessions.map((session) => ({ session, tone: ORDER[sessionTone(session, panes)] }))
    .sort((a, b) => a.tone - b.tone || a.session.title.localeCompare(b.session.title))
    .map(({ session }) => session);
}

/** the newest decisions last in the file, so the newest first here */
export function latestDecisions(session: string, decisions: readonly { id: string; text: string }[], count = 5): Decision[] {
  return decisions.slice(-count).reverse().map((decision) => ({ session, id: decision.id, text: decision.text }));
}

export function questionBuckets(response: ConductorDashboardResponse): { waitingNow: Item[]; open: Item[]; unrelayed: Item[]; decisions: Decision[] } {
  const buckets = { waitingNow: [] as Item[], open: [] as Item[], unrelayed: [] as Item[], decisions: [] as Decision[] };
  if (!response.configured) return buckets;
  const sessions = response.dashboard?.sessions ?? [];
  const claimed = new Set<string>();
  for (const session of sessions) {
    const pane = paneOf(session, response.panes);
    if (pane !== null) claimed.add(pane.pane_id);
    const kind = pane?.waiting === true ? pane.waiting_kind : null;
    const asked = session.questions.filter((question) => question.status === "asked");
    for (const question of asked) buckets.waitingNow.push({ session: session.title, question, kind });
    if (asked.length === 0 && pane?.waiting === true) buckets.waitingNow.push({ session: session.title, question: null, kind });
    for (const question of session.questions) {
      if (question.status === "open" || question.status === "sent") buckets.open.push({ session: session.title, question, kind: null });
      else if (question.status === "picked") buckets.unrelayed.push({ session: session.title, question, kind: null });
    }
    if (session.state !== null) buckets.decisions.push(...session.state.decisions.map((decision) => ({ session: session.title, id: decision.id, text: decision.text })));
  }
  for (const pane of Object.values(response.panes)) {
    if (pane.waiting && !claimed.has(pane.pane_id)) buckets.waitingNow.push({ session: pane.pane_id, question: null, kind: pane.waiting_kind });
  }
  buckets.decisions = buckets.decisions.slice(-5).reverse();
  return buckets;
}

export function resourceAlert(response: ConductorDashboardResponse): boolean {
  if (!response.configured) return false;
  const limits = response.dashboard?.conductor?.limits;
  const usage = "error" in response.usage ? null : response.usage;
  if (limits !== undefined && usage !== null) {
    if (usage.five_hour !== null && usage.five_hour.used_percent >= limits.fiveHourStop - STOP_MARGIN) return true;
    if (usage.week !== null && usage.week.used_percent >= limits.weekStop - STOP_MARGIN) return true;
  }
  const gpu = response.dashboard?.resources.gpu;
  return gpu !== undefined && "usedMb" in gpu && gpu.totalMb > 0 && gpu.usedMb / gpu.totalMb > GPU_ALERT;
}

export function agoLabel(ms: number): { n: number; unit: "s" | "min" | "h" } {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return { n: seconds, unit: "s" };
  if (seconds < 3600) return { n: Math.floor(seconds / 60), unit: "min" };
  return { n: Math.floor(seconds / 3600), unit: "h" };
}

/** tokens as "242k"; a dash for a number the server has not got yet, never "null" or "NaN" */
export function kTokens(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? "–" : `${Math.round(n / 1000)}k`;
}
