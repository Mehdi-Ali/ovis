import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { handlePinnedDocsRequest, PinnedDocsStore } from "../server/pinned-docs.ts";
import { parsePinArgs, runPin } from "./ovis-pin.ts";

const ENV = { HERDR_PANE_ID: "w1:p1" };
const CWD = resolve("/work");

describe("parsePinArgs", () => {
  it("pins a file on the caller's pane, its path made absolute", () => {
    expect(parsePinArgs(["plan.md"], ENV, CWD)).toEqual({ kind: "pin", url: "http://127.0.0.1:7317", pane: "w1:p1", path: resolve(CWD, "plan.md"), title: null });
  });

  it("takes a title, another pane and another address", () => {
    expect(parsePinArgs(["--title", "Device test plan", "plan.md", "--pane", "w2:p3", "--url", "http://127.0.0.1:9000/"], ENV, CWD))
      .toEqual({ kind: "pin", url: "http://127.0.0.1:9000", pane: "w2:p3", path: resolve(CWD, "plan.md"), title: "Device test plan" });
  });

  it("reads the port and the address from the environment", () => {
    expect(parsePinArgs(["--list"], { ...ENV, OVIS_PORT: "8123" }, CWD)).toEqual({ kind: "list", url: "http://127.0.0.1:8123", pane: "w1:p1" });
    expect(parsePinArgs(["--list", "--all"], { OVIS_URL: "http://localhost:1" }, CWD)).toEqual({ kind: "list", url: "http://localhost:1", pane: null });
  });

  it("removes and moves", () => {
    expect(parsePinArgs(["--remove", "plan.md"], ENV, CWD)).toMatchObject({ kind: "remove", pane: "w1:p1", path: resolve(CWD, "plan.md") });
    expect(parsePinArgs(["--move", "w1:p1", "w1:p9"], {}, CWD)).toMatchObject({ kind: "move", from: "w1:p1", to: "w1:p9" });
  });

  it("says what is wrong with the arguments", () => {
    const error = (argv: string[], env = ENV as Record<string, string>) => (parsePinArgs(argv, env, CWD) as { error: string }).error;
    expect(error([])).toBe("Name the file to pin");
    expect(error(["a.md", "b.md"])).toBe("One file at a time");
    expect(error(["a.md"], {})).toContain("No pane");
    expect(error(["--list"], {})).toContain("--all");
    expect(error(["--move", "w1:p1"])).toContain("two different panes");
    expect(error(["--move", "w1:p1", "w1:p1"])).toContain("two different panes");
    expect(error(["--title"])).toBe("--title needs a value");
    expect(error(["--nope", "a.md"])).toBe("Unknown option --nope");
    expect(error(["--list", "--remove", "a.md"])).toContain("one of");
  });

  it("asks for help", () => {
    expect(parsePinArgs(["--help"], {}, CWD)).toEqual({ kind: "help" });
  });
});

describe("runPin against the route", () => {
  let root: string;
  let server: ReturnType<typeof Bun.serve>;
  let out: string[];
  let err: string[];
  let url: string;
  const io = () => ({ fetch: (address: string, init?: RequestInit) => fetch(address, init), out: (line: string) => out.push(line), err: (line: string) => err.push(line) });
  const run = (argv: string[], env: Record<string, string> = ENV) => runPin([...argv, "--url", url], env, root, io());

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ovis-pin-"));
    const store = new PinnedDocsStore(join(root, "state"));
    const panes = async () => new Set(["w1:p1", "w1:p2"]);
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => (await handlePinnedDocsRequest(request, new URL(request.url), false, { store, panes })) ?? new Response("not found", { status: 404 }) });
    url = `http://127.0.0.1:${server.port}`;
    out = [];
    err = [];
    writeFileSync(join(root, "plan.md"), "# Device test plan\n\nsteps\n");
    writeFileSync(join(root, "handoff.md"), "no heading\n");
  });
  afterEach(async () => {
    await server.stop(true);
    rmSync(root, { recursive: true, force: true });
  });

  it("pins, lists, renames, unpins", async () => {
    expect(await run(["plan.md"])).toBe(0);
    expect(out.pop()).toBe('Pinned "Device test plan" to w1:p1 (1 pinned)');
    expect(await run(["handoff.md", "--title", "Hand-off"])).toBe(0);
    expect(out.pop()).toBe('Pinned "Hand-off" to w1:p1 (2 pinned)');
    expect(await run(["plan.md", "--title", "Plan v2"])).toBe(0);
    expect(out.pop()).toBe('Pinned "Plan v2" to w1:p1 (2 pinned)');
    expect(await run(["--list"])).toBe(0);
    expect(out).toEqual([`Plan v2\t${join(root, "plan.md")}`, `Hand-off\t${join(root, "handoff.md")}`]);
    out = [];
    expect(await run(["--remove", "plan.md"])).toBe(0);
    expect(out.pop()).toBe(`Unpinned ${join(root, "plan.md")} from w1:p1 (1 pinned)`);
    expect(err).toEqual([]);
  });

  it("carries a chat's pins to the pane a session relayed to", async () => {
    await run(["plan.md"]);
    await run(["handoff.md"]);
    out = [];
    expect(await run(["--move", "w1:p1", "w1:p2"], {})).toBe(0);
    expect(out.pop()).toBe("Carried 2 pinned docs from w1:p1 to w1:p2 (2 pinned there)");
    expect(await run(["--list", "--all"], {})).toBe(0);
    expect(out.map((line) => line.split("\t")[0])).toEqual(["w1:p2", "w1:p2"]);
  });

  it("says why Ovis refused, and exits 1", async () => {
    expect(await run(["missing.md"])).toBe(1);
    expect(err.pop()).toContain("is not an existing file");
    expect(await run(["plan.md", "--pane", "w9:p9"])).toBe(1);
    expect(err.pop()).toBe("ovis-pin: herdr has no pane w9:p9");
  });

  it("says when Ovis cannot be reached or is a build without the feature", async () => {
    expect(await runPin(["plan.md", "--url", "http://127.0.0.1:1"], ENV, root, io())).toBe(1);
    expect(err.pop()).toContain("cannot reach Ovis at http://127.0.0.1:1");
    expect(await runPin(["plan.md"], ENV, root, { ...io(), fetch: async () => new Response("not found", { status: 404 }) })).toBe(1);
    expect(err.pop()).toContain("from before the feature");
    const unknown = async () => new Response(JSON.stringify({ error: { code: "not_found", message: "unknown endpoint /api/pinned-docs" } }), { status: 404 });
    expect(await runPin(["plan.md"], ENV, root, { ...io(), fetch: unknown })).toBe(1);
    expect(err.pop()).toContain("from before the feature");
  });

  it("exits 2 on arguments it cannot read, without asking Ovis", async () => {
    let asked = false;
    expect(await runPin([], ENV, root, { ...io(), fetch: async () => { asked = true; return new Response("{}"); } })).toBe(2);
    expect(asked).toBe(false);
    expect(err[0]).toBe("ovis-pin: Name the file to pin");
  });
});
