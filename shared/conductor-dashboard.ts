/**
 * The Conductor dashboard: the document the collector script prints and the answer of
 * GET /api/conductor-dashboard (server/conductor-dashboard.ts). Fork code, local patch.
 */

export type SourceStamp = { at: string } | { error: string };

export type Hold = { resource: string; holder: string; since?: string; waiting: string[] };
export type Asset = { path: string; owner: string; order?: string };
export type Pin = { lane: string; owner: string };

export interface StateJson {
  schema: number;
  updated: string;
  session: { title: string; worktree: string; branch: string; relayLine: number; plan: string };
  milestones: {
    id: string;
    title: string;
    status: "todo" | "in-progress" | "done" | "dropped";
    gate?: string;
    commit?: string;
    steps?: { title: string; done: boolean }[];
  }[];
  current: { milestone: string; step?: number; inFlight?: string; retriesSpent: number } | null;
  previous: string;
  next: string[];
  blockers: { what: string; on: string; question?: string }[];
  questions: {
    id: string;
    text: string;
    options: string[];
    recommended: string | null;
    status: "open" | "sent" | "answered";
    pick: string | null;
    blocks?: string;
  }[];
  decisions: { id: string; text: string }[];
  depends: { on: string; what: string; direction: "they-wait" | "we-wait" }[];
}

export interface MergedQuestion {
  id: string; text: string | null; options: string[]; recommended: string | null;
  status: "open" | "sent" | "asked" | "picked" | "relayed" | "answered";
  pick: string | null; blocks: string | null; askedAt: string | null; relayedAt: string | null;
  unknown: boolean; // ledger entry with no matching question
}

export interface ConductorSession {
  title: string;
  managed: boolean;
  parked: string | null;
  // The usage fields are null for a session whose transcript has no usage yet.
  live: { sessionId: string; cwd: string; status: string; ctx: number | null; line: number | null; pct: number | null;
          model: string | null; ttl: string | null; idleMin: number | null; cacheLeftMin: number | null;
          lastTurnAt: string | null } | null;
  herdr: { paneId: string; agentStatus: string; workspaceId: string; tabId: string } | null;
  head: string | null; // short git head of the worktree
  state: StateJson | null; // the validated file, verbatim
  stateNote: null | "no work state" | "state.json invalid" | "may be stale";
  stateErrors: string[]; // first 5 validator lines when invalid
  warnings: string[]; // "duplicate title", "state.json title differs"
  progress: { milestoneId: string; milestoneTitle: string; step: number | null; steps: number | null;
              stepPct: number | null; planDone: number; planTotal: number } | null;
  questions: MergedQuestion[];
}

export interface ConductorDocument {
  schema: 1;
  generatedAt: string; // ISO
  sources: { sessions: SourceStamp; herdr: SourceStamp; gpu: SourceStamp; system: SourceStamp; conductor: SourceStamp };
  conductor: { updated: string; limits: { fiveHourStop: number; weekStop: number; note?: string };
               holds: Hold[]; assets: Asset[]; pins: Pin[] } | null;
  sessions: ConductorSession[]; // conductor.json order, then unmanaged by title
  resources: {
    gpu: { usedMb: number; totalMb: number; utilPct: number; apps: string[] } | { error: string };
    ram: { freeMb: number; totalMb: number } | { error: string };
    editors: { pid: number; project: string; worktree: string }[] | { error: string };
  };
}

export interface UsageLine { used_percent: number; resets_at: string | null }

export interface ConductorPane {
  pane_id: string;
  agent_status: string;
  waiting: boolean;
  waiting_kind: "permission" | "question" | null;
}

export type ConductorUsage =
  | { five_hour: UsageLine | null; week: UsageLine | null; checked_at: string | null; problem: string | null }
  | { error: string };

export type ConductorDashboardResponse =
  | { configured: false }
  | { configured: true; fetched_at: string;
      dashboard: ConductorDocument | null; error: string | null;
      panes: Record<string /* session id */, ConductorPane>;
      usage: ConductorUsage };
