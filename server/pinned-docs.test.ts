import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { MAX_PINS_PER_PANE, PINNED_DOCS_MOVE_PATH, PINNED_DOCS_PATH, pinBody, pinHeading, pinMoveBody, pinTitle, pinTitleFromPath, samePinPath, type PinnedDocsResponse } from "../shared/pinned-docs.ts";
import { handlePinnedDocsRequest, PinLimitError, PinnedDocsStore, type PinnedDocsDeps } from "./pinned-docs.ts";

let root: string;
let stateDir: string;
let docs: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pinned-docs-"));
  stateDir = join(root, "state");
  docs = join(root, "docs");
  mkdirSync(docs);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const doc = (name: string, text = "body\n"): string => {
  const path = join(docs, name);
  writeFileSync(path, text);
  return path;
};
const at = (iso: string) => () => new Date(iso);

describe("shared pin checks", () => {
  it("reads a pin body and trims its title to one line", () => {
    expect(pinBody({ pane: "w1:p1", path: "C:/a.md", title: "  Test\n plan " })).toEqual({ pane: "w1:p1", path: "C:/a.md", title: "Test plan" });
    expect(pinBody({ pane: "w1:p1", path: "C:/a.md" })).toEqual({ pane: "w1:p1", path: "C:/a.md", title: null });
  });

  it("refuses a body without a pane or a path, and a title that is not text", () => {
    expect(pinBody({ path: "C:/a.md" })).toBeNull();
    expect(pinBody({ pane: "w1:p1", path: "" })).toBeNull();
    expect(pinBody({ pane: "w1:p1", path: "C:/a.md", title: 3 })).toBeNull();
    expect(pinBody([])).toBeNull();
  });

  it("reads a move body of two different panes", () => {
    expect(pinMoveBody({ from: "a", to: "b" })).toEqual({ from: "a", to: "b" });
    expect(pinMoveBody({ from: "a", to: "a" })).toBeNull();
    expect(pinMoveBody({ from: "a" })).toBeNull();
  });

  it("cuts a long title", () => {
    expect(pinTitle("x".repeat(300))!.length).toBe(120);
    expect(pinTitle("   ")).toBeNull();
  });

  it("names a pin after its file", () => {
    expect(pinTitleFromPath("D:\\logbook\\_Docs\\device-test-plan.md")).toBe("device-test-plan");
    expect(pinTitleFromPath("/home/x/HANDOFF.markdown")).toBe("HANDOFF");
    expect(pinTitleFromPath("/home/x/notes.txt")).toBe("notes.txt");
  });

  it("finds the first heading outside a code fence", () => {
    expect(pinHeading("---\nstatus: x\n---\n\n```\n# not this\n```\n# Device **test** plan #\n\n# Second\n")).toBe("Device test plan");
    expect(pinHeading("no heading\n## only a second level\n")).toBeNull();
  });

  it("matches Windows paths whatever their slashes and case", () => {
    expect(samePinPath("C:\\Users\\A\\x.md", "c:/users/a/x.md")).toBe(true);
    expect(samePinPath("/home/a/x.md", "/home/A/x.md")).toBe(false);
    expect(samePinPath("/home/a/x.md", "/home/a/x.md/")).toBe(true);
  });
});

describe("PinnedDocsStore", () => {
  it("starts empty and keeps a pin across a restart", () => {
    const store = new PinnedDocsStore(stateDir, at("2026-12-10T10:00:00.000Z"));
    expect(store.list()).toEqual([]);
    store.pin("w1:p1", "C:\\docs\\plan.md", "Test plan");
    expect(new PinnedDocsStore(stateDir).list("w1:p1")).toEqual([{ pane: "w1:p1", path: "C:\\docs\\plan.md", title: "Test plan", pinned_at: "2026-12-10T10:00:00.000Z" }]);
  });

  it("lists one pane's pins, oldest first", () => {
    const store = new PinnedDocsStore(stateDir);
    store.pin("a", "/x/1.md", "One");
    store.pin("b", "/x/other.md", "Other");
    store.pin("a", "/x/2.md", "Two");
    expect(store.list("a").map((pin) => pin.title)).toEqual(["One", "Two"]);
    expect(store.list().length).toBe(3);
  });

  it("pinning the same file again renames it in place", () => {
    const store = new PinnedDocsStore(stateDir, at("2026-12-10T10:00:00.000Z"));
    store.pin("a", "C:\\x\\1.md", "One");
    store.pin("a", "C:\\x\\2.md", "Two");
    const pins = store.pin("a", "c:/x/1.md", "Renamed");
    expect(pins.map((pin) => pin.title)).toEqual(["Renamed", "Two"]);
    expect(pins[0]!.path).toBe("C:\\x\\1.md");
  });

  it("refuses a pin past the limit of one pane, and leaves other panes alone", () => {
    const store = new PinnedDocsStore(stateDir);
    for (let index = 0; index < MAX_PINS_PER_PANE; index += 1) store.pin("a", `/x/${index}.md`, `${index}`);
    expect(() => store.pin("a", "/x/more.md", "more")).toThrow(PinLimitError);
    expect(store.pin("b", "/x/more.md", "more").length).toBe(1);
    expect(store.list("a").length).toBe(MAX_PINS_PER_PANE);
  });

  it("unpins by path, and unpinning what is not pinned changes nothing", () => {
    const store = new PinnedDocsStore(stateDir);
    store.pin("a", "C:\\x\\1.md", "One");
    expect(store.unpin("a", "/nowhere.md").length).toBe(1);
    expect(store.unpin("a", "c:/x/1.md")).toEqual([]);
    expect(new PinnedDocsStore(stateDir).list()).toEqual([]);
  });

  it("carries a pane's pins to another pane, in order, without doubling a file both hold", () => {
    const store = new PinnedDocsStore(stateDir);
    store.pin("old", "/x/1.md", "One");
    store.pin("old", "/x/2.md", "Two");
    store.pin("new", "/x/2.md", "Two already");
    expect(store.move("old", "new")).toBe(2);
    expect(store.list("old")).toEqual([]);
    expect(store.list("new").map((pin) => pin.title)).toEqual(["Two already", "One"]);
    expect(store.move("old", "new")).toBe(0);
  });

  it("keeps a closed pane's pins for a week, so a relay can still carry them", () => {
    let now = "2026-12-01T00:00:00.000Z";
    const store = new PinnedDocsStore(stateDir, () => new Date(now));
    store.pin("gone", "/x/1.md", "One");
    store.pin("live", "/x/1.md", "One");
    now = "2026-12-07T23:00:00.000Z";
    store.prune(new Set(["live"]));
    expect(store.list("gone").length).toBe(1);
    now = "2026-12-08T01:00:00.000Z";
    store.prune(new Set(["live"]));
    expect(store.list().map((pin) => pin.pane)).toEqual(["live"]);
  });

  it("a pane herdr moved keeps its pins", () => {
    const store = new PinnedDocsStore(stateDir);
    store.pin("w1:p1", "/x/1.md", "One");
    store.moved("w1:p1", "w2:p9");
    expect(store.list("w1:p1")).toEqual([]);
    expect(store.list("w2:p9").map((pin) => pin.title)).toEqual(["One"]);
  });

  it("a file that is not JSON starts empty and is kept as .bad at the first change", () => {
    mkdirSync(stateDir, { recursive: true });
    const path = join(stateDir, "pinned-docs.json");
    writeFileSync(path, "{ not json");
    const store = new PinnedDocsStore(stateDir);
    expect(store.list()).toEqual([]);
    store.pin("a", "/x/1.md", "One");
    expect(readFileSync(`${path}.bad`, "utf8")).toBe("{ not json");
    expect(JSON.parse(readFileSync(path, "utf8")).pins.length).toBe(1);
  });

  it("skips rows that are not pins", () => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "pinned-docs.json"), JSON.stringify({ pins: [{ pane: "a", path: "/x/1.md", title: "One", pinned_at: "2026-12-10T10:00:00.000Z" }, { pane: 3 }, "x"] }));
    expect(new PinnedDocsStore(stateDir).list().map((pin) => pin.title)).toEqual(["One"]);
  });
});

describe("handlePinnedDocsRequest", () => {
  const LIVE = new Set(["w1:p1", "w1:p2"]);
  let store: PinnedDocsStore;
  const deps = (over: Partial<PinnedDocsDeps> = {}): PinnedDocsDeps => ({ store, panes: async () => LIVE, ...over });
  const call = (method: string, path: string, body?: unknown, readOnly = false, over: Partial<PinnedDocsDeps> = {}) => {
    const url = new URL(`http://127.0.0.1${path}`);
    const request = new Request(url, { method, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    return handlePinnedDocsRequest(request, url, readOnly, deps(over));
  };
  const pins = async (response: Response | null) => ((await response!.json()) as PinnedDocsResponse).pins;
  const code = async (response: Response | null) => ((await response!.json()) as { error: { code: string } }).error.code;

  beforeEach(() => { store = new PinnedDocsStore(stateDir); });

  it("other paths are not handled", async () => {
    expect(await call("GET", "/api/other")).toBeNull();
    expect(await call("GET", `${PINNED_DOCS_PATH}/else`)).toBeNull();
  });

  it("refuses a watching device, whatever the method", async () => {
    for (const method of ["GET", "POST", "DELETE"]) {
      const response = await call(method, PINNED_DOCS_PATH, method === "POST" ? { pane: "w1:p1", path: doc("a.md") } : undefined, true);
      expect(response!.status).toBe(403);
      expect(await code(response)).toBe("read_only");
    }
    expect((await call("POST", PINNED_DOCS_MOVE_PATH, { from: "w1:p1", to: "w1:p2" }, true))!.status).toBe(403);
  });

  it("pins a file under the title given, and lists it for its pane only", async () => {
    const path = doc("plan.md");
    const response = await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path, title: "Device test plan" });
    expect(response!.status).toBe(200);
    expect(response!.headers.get("cache-control")).toBe("no-store");
    expect(await pins(response)).toMatchObject([{ pane: "w1:p1", path: resolve(path), title: "Device test plan" }]);
    expect((await pins(await call("GET", `${PINNED_DOCS_PATH}?pane=w1%3Ap1`))).length).toBe(1);
    expect(await pins(await call("GET", `${PINNED_DOCS_PATH}?pane=w1%3Ap2`))).toEqual([]);
    expect((await pins(await call("GET", PINNED_DOCS_PATH))).length).toBe(1);
  });

  it("names an untitled pin after the file's first heading, then after its name", async () => {
    expect((await pins(await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc("a.md", "# Hand-off to M4\n\ntext\n") })))[0]!.title).toBe("Hand-off to M4");
    expect((await pins(await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc("audit-report.md", "no heading\n") })))[1]!.title).toBe("audit-report");
  });

  it("refuses a pane herdr does not have", async () => {
    const response = await call("POST", PINNED_DOCS_PATH, { pane: "w9:p9", path: doc("a.md") });
    expect(response!.status).toBe(404);
    expect(await code(response)).toBe("unknown_pane");
  });

  it("refuses a path that is not an existing file", async () => {
    for (const path of [join(docs, "missing.md"), docs, "relative/plan.md"]) {
      const response = await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path });
      expect(response!.status).toBe(400);
      expect(await code(response)).toBe("not_a_file");
    }
    expect(store.list()).toEqual([]);
  });

  it("refuses a body that is not a pin", async () => {
    expect(await code(await call("POST", PINNED_DOCS_PATH, "{ not json"))).toBe("invalid_json");
    expect(await code(await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1" }))).toBe("invalid_body");
  });

  it("answers 409 past the limit", async () => {
    for (let index = 0; index < MAX_PINS_PER_PANE; index += 1) await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc(`${index}.md`) });
    const response = await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc("more.md") });
    expect(response!.status).toBe(409);
    expect(await code(response)).toBe("too_many_pins");
  });

  it("unpins by pane and path", async () => {
    const path = doc("plan.md");
    await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path });
    const response = await call("DELETE", `${PINNED_DOCS_PATH}?pane=${encodeURIComponent("w1:p1")}&path=${encodeURIComponent(path)}`);
    expect(await pins(response)).toEqual([]);
    expect((await call("DELETE", `${PINNED_DOCS_PATH}?pane=w1%3Ap1`))!.status).toBe(400);
  });

  it("carries pins to another live pane, and says how many", async () => {
    await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc("plan.md"), title: "Plan" });
    const response = await call("POST", PINNED_DOCS_MOVE_PATH, { from: "w1:p1", to: "w1:p2" });
    expect(await response!.json()).toMatchObject({ moved: 1, pins: [{ pane: "w1:p2", title: "Plan" }] });
    expect((await pins(await call("GET", `${PINNED_DOCS_PATH}?pane=w1%3Ap2`))).length).toBe(1);
    expect(await code(await call("POST", PINNED_DOCS_MOVE_PATH, { from: "w1:p1", to: "w9:p9" }))).toBe("unknown_pane");
    expect(await code(await call("POST", PINNED_DOCS_MOVE_PATH, { from: "w1:p1", to: "w1:p1" }))).toBe("invalid_body");
  });

  it("carries the pins of a pane that is already closed", async () => {
    store.pin("closed", resolve(doc("plan.md")), "Plan");
    expect(await (await call("POST", PINNED_DOCS_MOVE_PATH, { from: "closed", to: "w1:p2" }))!.json()).toMatchObject({ moved: 1 });
  });

  it("lists and unpins while herdr cannot be asked", async () => {
    await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc("plan.md") });
    const down = { panes: async () => { throw new Error("herdr is down"); } };
    expect((await pins(await call("GET", `${PINNED_DOCS_PATH}?pane=w1%3Ap1`, undefined, false, down))).length).toBe(1);
    expect((await call("POST", PINNED_DOCS_PATH, { pane: "w1:p1", path: doc("other.md") }, false, down))!.status).toBe(500);
  });

  it("refuses other methods", async () => {
    expect((await call("PUT", PINNED_DOCS_PATH, {}))!.status).toBe(405);
    expect((await call("GET", PINNED_DOCS_MOVE_PATH))!.status).toBe(405);
  });

  it("writes nothing for a refused pin", async () => {
    await call("POST", PINNED_DOCS_PATH, { pane: "w9:p9", path: doc("a.md") });
    expect(existsSync(join(stateDir, "pinned-docs.json"))).toBe(false);
  });
});
