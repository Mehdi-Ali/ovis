import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ConductorDashboardResponse } from "../shared/conductor-dashboard.ts";
import type { SessionSnapshot } from "../shared/protocol.ts";
import type { UsageReport } from "../shared/usage.ts";
import { unitHerdrOnly } from "../scripts/test-herdr.ts";
import { handleConductorDashboardRequest, resetConductorDashboardCache } from "./conductor-dashboard.ts";
import { createServer } from "./index.ts";

type Deps = Parameters<typeof handleConductorDashboardRequest>[3];
type Configured = Extract<ConductorDashboardResponse, { configured: true }>;

const DOCUMENT = JSON.stringify({
  schema: 1,
  generatedAt: "2026-12-10T10:00:00.000Z",
  sources: { sessions: { at: "x" }, herdr: { at: "x" }, gpu: { at: "x" }, system: { at: "x" }, conductor: { at: "x" } },
  conductor: null,
  sessions: [],
  resources: { gpu: { error: "none" }, ram: { error: "none" }, editors: [] },
});
const PATH = "/api/conductor-dashboard";
const get = (path = PATH, method = "GET") => new Request(`http://127.0.0.1${path}`, { method });
const win = (kind: "session" | "week", scope: string | null, used: number) => ({ kind, scope, used_percent: used, resets_at: `r${used}`, starts_at: null });
const REPORT = { providers: [{ id: "claude", key: "claude:a", account: null, plan: null, windows: [win("session", null, 41), win("week", null, 63), win("week", "Sonnet", 90)], problem: null, checked_at: "2026-12-10T10:00:00Z" }] } as unknown as UsageReport;
const SNAPSHOT = { panes: [
  { pane_id: "p1", agent_status: "blocked", agent_kind: "question", agent_session: { agent: "claude", kind: "id", source: "x", value: "s1" } },
  { pane_id: "p2", agent_status: "working", agent_session: { agent: "claude", kind: "id", source: "x", value: "s2" } },
  { pane_id: "p3", agent_status: "idle", agent_session: null },
] } as unknown as SessionSnapshot;

function deps(over: Partial<Deps> = {}): Deps {
  return {
    snapshot: async () => SNAPSHOT,
    usage: { report: async () => REPORT },
    env: { OVIS_CONDUCTOR_COLLECTOR: "collector.js" },
    runCollector: async () => DOCUMENT,
    ...over,
  };
}
const call = (over: Partial<Deps> = {}, readOnly = false) => handleConductorDashboardRequest(get(), PATH, readOnly, deps(over));
const body = async (response: Response | null) => (await response!.json()) as Configured;

describe("handleConductorDashboardRequest", () => {
  beforeEach(() => resetConductorDashboardCache());

  it("other paths are not handled", async () => {
    expect(await handleConductorDashboardRequest(get("/api/other"), "/api/other", false, deps())).toBeNull();
  });

  it("refuses a non-GET", async () => {
    const response = await handleConductorDashboardRequest(get(PATH, "POST"), PATH, false, deps());
    expect(response!.status).toBe(400);
  });

  it("refuses a watching device", async () => {
    const response = await call({}, true);
    expect(response!.status).toBe(403);
    expect(((await response!.json()) as { error: { code: string } }).error.code).toBe("read_only");
  });

  it("not configured without the env var", async () => {
    let runs = 0;
    for (const env of [{}, { OVIS_CONDUCTOR_COLLECTOR: "" }]) {
      const response = await call({ env, runCollector: async () => { runs += 1; return DOCUMENT; } });
      expect(await response!.json()).toEqual({ configured: false });
    }
    expect(runs).toBe(0);
  });

  it("returns the collector document", async () => {
    const response = await call();
    expect(response!.status).toBe(200);
    expect(response!.headers.get("cache-control")).toBe("no-store");
    const answer = await body(response);
    expect(answer.dashboard?.schema).toBe(1);
    expect(answer.error).toBeNull();
  });

  it("caches the collector for 10 s", async () => {
    let runs = 0;
    let at = 1_000_000;
    const counted = { runCollector: async () => { runs += 1; return DOCUMENT; }, now: () => at };
    await call(counted);
    at += 9_000;
    await call(counted);
    expect(runs).toBe(1);
    at += 2_000;
    await call(counted);
    expect(runs).toBe(2);
  });

  it("shares one in-flight run", async () => {
    let runs = 0;
    let finish: (out: string) => void = () => undefined;
    const slow = { runCollector: () => { runs += 1; return new Promise<string>((resolve) => { finish = resolve; }); } };
    const both = Promise.all([call(slow), call(slow)]);
    await Bun.sleep(10);
    finish(DOCUMENT);
    const [first, second] = await both;
    expect(runs).toBe(1);
    expect((await body(first)).dashboard?.schema).toBe(1);
    expect((await body(second)).dashboard?.schema).toBe(1);
  });

  it("collector failure", async () => {
    const response = await call({ runCollector: async () => { throw new Error("exit 1"); } });
    expect(response!.status).toBe(200);
    const answer = await body(response);
    expect(answer.dashboard).toBeNull();
    expect(answer.error).toContain("exit 1");
    expect(Object.keys(answer.panes)).toEqual(["s1", "s2"]);
    expect("five_hour" in answer.usage).toBe(true);
  });

  it("unparseable collector output", async () => {
    const response = await call({ runCollector: async () => "not json" });
    expect(response!.status).toBe(200);
    const answer = await body(response);
    expect(answer.dashboard).toBeNull();
    expect(typeof answer.error).toBe("string");
    expect(Object.keys(answer.panes)).toEqual(["s1", "s2"]);
    expect("five_hour" in answer.usage).toBe(true);
  });

  it("maps blocked panes to waiting", async () => {
    const { panes } = await body(await call());
    expect(panes["s1"]).toEqual({ pane_id: "p1", agent_status: "blocked", waiting: true, waiting_kind: "question" });
    expect(panes["s2"]).toEqual({ pane_id: "p2", agent_status: "working", waiting: false, waiting_kind: null });
  });

  it("reads five-hour and week usage", async () => {
    const { usage } = await body(await call());
    expect(usage).toEqual({ five_hour: { used_percent: 41, resets_at: "r41" }, week: { used_percent: 63, resets_at: "r63" }, checked_at: "2026-12-10T10:00:00Z", problem: null });
  });

  it("usage failure does not fail the route", async () => {
    const answer = await body(await call({ usage: { report: async () => { throw new Error("no usage"); } } }));
    expect("error" in answer.usage && answer.usage.error).toContain("no usage");
    expect(answer.dashboard?.schema).toBe(1);
  });

  it("runs a real script", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ovis-conductor-collector-"));
    try {
      const script = join(dir, "collector.js");
      writeFileSync(script, `process.stdout.write(${JSON.stringify(DOCUMENT)});\n`);
      const answer = await body(await handleConductorDashboardRequest(get(), PATH, false, {
        snapshot: async () => SNAPSHOT,
        usage: { report: async () => REPORT },
        env: { OVIS_CONDUCTOR_NODE: process.execPath, OVIS_CONDUCTOR_COLLECTOR: script },
      }));
      expect(answer.error).toBeNull();
      expect(answer.dashboard?.schema).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("GET /api/conductor-dashboard on the server", () => {
  const WATCH_TOKEN = "w".repeat(64);
  let server: ReturnType<typeof createServer>;
  let root: string;
  let restoreHerdr: () => void;
  const savedCollector = process.env["OVIS_CONDUCTOR_COLLECTOR"];

  beforeAll(() => {
    // no herdr answers for this server: it can never reach the one the user works in
    restoreHerdr = unitHerdrOnly();
    process.env["OVIS_CONDUCTOR_COLLECTOR"] = join(tmpdir(), "ovis-conductor-no-such-collector.js");
    root = mkdtempSync(join(tmpdir(), "ovis-conductor-route-"));
    const state = join(root, "state");
    mkdirSync(state);
    writeFileSync(join(state, "devices.json"), JSON.stringify({ gate_closed_at: new Date().toISOString(), devices: [{ id: "0123456789abcdef", label: "Watch fixture", role: "watch", token_hash: createHash("sha256").update(WATCH_TOKEN).digest("hex"), created_at: new Date().toISOString(), last_seen_at: null }] }), { mode: 0o600 });
    server = createServer({ port: 0, hostname: "127.0.0.1", stateDir: state, token: "conductor-browser-token", machines: false, sidecar: false, tailscaleOwner: null });
  });
  afterEach(() => resetConductorDashboardCache());
  afterAll(() => {
    server.stop();
    rmSync(root, { recursive: true, force: true });
    if (savedCollector === undefined) delete process.env["OVIS_CONDUCTOR_COLLECTOR"]; else process.env["OVIS_CONDUCTOR_COLLECTOR"] = savedCollector;
    restoreHerdr();
  });

  it("watch device gets 403 from the server", async () => {
    const response = await fetch(`http://127.0.0.1:${server.port}${PATH}`, { headers: { cookie: `ovis_device=${WATCH_TOKEN}`, "x-forwarded-for": "100.64.0.9" } });
    expect([response.status, ((await response.json()) as { error: { code: string } }).error.code]).toEqual([403, "read_only"]);
  });
});
