/**
 * GET /api/conductor-dashboard: the Conductor dashboard's data. Local patch: inert unless
 * OVIS_CONDUCTOR_COLLECTOR names a script. The collector (run with node) prints one JSON document;
 * this route passes it through with each session's pane state and the Claude plan limits.
 * The dispatcher in dispatch.ts runs the access gate first; a watching device is refused here.
 */
import type { ConductorDashboardResponse, ConductorDocument, ConductorPane, ConductorUsage, UsageLine } from "../shared/conductor-dashboard.ts";
import type { SessionSnapshot } from "../shared/protocol.ts";
import type { UsageReport, UsageWindow } from "../shared/usage.ts";
import { badRequest, jsonResponse, setRequestRoute } from "./http.ts";

const ROUTE = "/api/conductor-dashboard";
const DEFAULT_NODE = "C:/Program Files/nodejs/node.exe";
const CACHE_MS = 10_000;
const COLLECTOR_TIMEOUT_MS = 15_000;

export interface ConductorDashboardDeps {
  snapshot: () => Promise<SessionSnapshot>;
  usage: { report(refresh?: boolean): Promise<UsageReport> };
  env?: Record<string, string | undefined>;
  runCollector?: (node: string, script: string) => Promise<string>;
  now?: () => number;
}

interface Outcome { dashboard: ConductorDocument | null; error: string | null }
/** The latest run, finished or not: concurrent requests share it, and it is read again 10 s after it ended. */
interface Slot { key: string; outcome: Promise<Outcome>; endedAt: number | null }

let slot: Slot | null = null;

/** Tests only. */
export function resetConductorDashboardCache(): void {
  slot = null;
}

async function spawnCollector(node: string, script: string): Promise<string> {
  const child = Bun.spawn([node, script], { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true, timeout: COLLECTOR_TIMEOUT_MS, killSignal: "SIGKILL" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout as ReadableStream<Uint8Array>).text(),
    new Response(child.stderr as ReadableStream<Uint8Array>).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`collector failed (${child.signalCode ?? `exit ${code}`}): ${err.trim().slice(0, 200)}`);
  return out;
}

async function runOnce(run: (node: string, script: string) => Promise<string>, node: string, script: string): Promise<Outcome> {
  try {
    const parsed: unknown = JSON.parse(await run(node, script));
    if (typeof parsed !== "object" || parsed === null || (parsed as { schema?: unknown }).schema !== 1) return { dashboard: null, error: "collector printed an unexpected document" };
    return { dashboard: parsed as ConductorDocument, error: null };
  } catch (error) {
    return { dashboard: null, error: error instanceof Error ? error.message : String(error) };
  }
}

async function panesOf(snapshot: () => Promise<SessionSnapshot>): Promise<Record<string, ConductorPane>> {
  const panes: Record<string, ConductorPane> = {};
  try {
    for (const pane of (await snapshot()).panes) {
      const id = pane.agent_session?.value;
      if (!id) continue;
      const waiting = pane.agent_status === "blocked";
      const kind = pane.agent_kind;
      panes[id] = { pane_id: pane.pane_id, agent_status: pane.agent_status, waiting, waiting_kind: waiting && (kind === "permission" || kind === "question") ? kind : null };
    }
  } catch {
    // no pane state: the page shows the document alone
  }
  return panes;
}

async function usageOf(usage: ConductorDashboardDeps["usage"]): Promise<ConductorUsage> {
  try {
    const claude = (await usage.report(false)).providers.filter((provider) => provider.id === "claude");
    const provider = claude.find((candidate) => candidate.problem === null) ?? claude[0];
    const line = (kind: UsageWindow["kind"]): UsageLine | null => {
      const window = provider?.windows.find((candidate) => candidate.kind === kind && candidate.scope === null);
      return window === undefined ? null : { used_percent: window.used_percent, resets_at: window.resets_at };
    };
    return { five_hour: line("session"), week: line("week"), checked_at: provider?.checked_at ?? null, problem: provider?.problem ?? null };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export async function handleConductorDashboardRequest(request: Request, pathname: string, readOnly: boolean, deps: ConductorDashboardDeps): Promise<Response | null> {
  if (pathname !== ROUTE) return null;
  setRequestRoute(pathname);
  if (request.method !== "GET") return badRequest("method_not_allowed", "use GET");
  if (readOnly) return jsonResponse({ error: { code: "read_only", message: "this device can only watch" } }, 403);
  const env = deps.env ?? process.env;
  const script = env["OVIS_CONDUCTOR_COLLECTOR"];
  const noStore = { "cache-control": "no-store" };
  if (!script) return jsonResponse({ configured: false } satisfies ConductorDashboardResponse, 200, noStore);
  const node = env["OVIS_CONDUCTOR_NODE"] ?? DEFAULT_NODE;
  const now = deps.now ?? Date.now;
  const key = `${node}\n${script}`;
  // set before any await, so a request arriving while this one waits shares the run
  if (slot === null || slot.key !== key || (slot.endedAt !== null && now() - slot.endedAt >= CACHE_MS)) {
    const mine: Slot = { key, endedAt: null, outcome: runOnce(deps.runCollector ?? spawnCollector, node, script) };
    void mine.outcome.then(() => { mine.endedAt = now(); });
    slot = mine;
  }
  const [{ dashboard, error }, panes, usage] = await Promise.all([slot.outcome, panesOf(deps.snapshot), usageOf(deps.usage)]);
  const answer: ConductorDashboardResponse = { configured: true, fetched_at: new Date(now()).toISOString(), dashboard, error, panes, usage };
  return jsonResponse(answer, 200, noStore);
}
