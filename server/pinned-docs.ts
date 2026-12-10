/**
 * /api/pinned-docs: the docs pinned to an agent's chat (shared/pinned-docs.ts). Local patch.
 * The dispatcher in dispatch.ts runs the access gate first; a watching device is refused here,
 * for a pin's path and title say what a folder holds, as a directory listing does.
 */
import { open, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

import { MAX_PINS_PER_PANE, PINNED_DOCS_MOVE_PATH, PINNED_DOCS_PATH, pinBody, pinHeading, pinMoveBody, pinPaneId, pinPath, pinTitle, pinTitleFromPath, samePinPath, type PinnedDoc, type PinnedDocsResponse } from "../shared/pinned-docs.ts";
import { badRequest, conflictResponse, errorResponse, jsonResponse, readJsonObject, setRequestRoute } from "./http.ts";
import { damagedCopy, readStateDocument, writeStateDocument } from "./state-document.ts";

/** A closed pane's pins are kept this long, so a session that relayed to a fresh pane can still carry them over. */
const CLOSED_PANE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const HEADING_READ_BYTES = 8 * 1024;

/**
 * The live panes of this PC. A pane herdr restores when it starts again keeps its ID (and gets a new
 * terminal), so a pin is kept by pane ID alone and outlives a restart of herdr or of this PC.
 */
export type LivePanes = ReadonlySet<string>;

export class PinLimitError extends Error {
  constructor() { super(`A chat holds at most ${MAX_PINS_PER_PANE} pinned docs; unpin one first`); }
}

function keptPin(raw: unknown): PinnedDoc | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { pane, path, title, pinned_at } = raw as Record<string, unknown>;
  const paneId = pinPaneId(pane), file = pinPath(path), name = pinTitle(title);
  if (paneId === null || file === null || name === null || typeof pinned_at !== "string" || Number.isNaN(Date.parse(pinned_at))) return null;
  return { pane: paneId, path: file, title: name, pinned_at };
}

export class PinnedDocsStore {
  private pins: PinnedDoc[] = [];
  private readonly path: string;
  private damaged = false;

  constructor(stateDir: string, private readonly now: () => Date = () => new Date()) {
    this.path = join(stateDir, "pinned-docs.json");
    try {
      const read = readStateDocument(this.path);
      if (read.kind === "missing") return;
      const rows = read.kind === "json" && typeof read.value === "object" && read.value !== null ? (read.value as { pins?: unknown }).pins : undefined;
      if (!Array.isArray(rows)) {
        this.damaged = true;
        console.error(`${this.path} is ${read.kind === "malformed" ? "not JSON" : "not a list of pinned docs"}; the next change keeps it as ${damagedCopy(this.path)}`);
        return;
      }
      this.pins = rows.flatMap((row) => keptPin(row) ?? []);
    } catch (error) {
      // a missing file is a server that has pinned nothing yet; an unreadable one is not, but the chat works without its pins
      console.error(`Cannot read ${this.path} (${(error as NodeJS.ErrnoException).code ?? "error"}); pinned docs start empty`);
    }
  }

  /** A pane's pins, oldest first; every pin without one. */
  list(pane?: string): PinnedDoc[] {
    return this.pins.filter((pin) => pane === undefined || pin.pane === pane).map((pin) => ({ ...pin }));
  }

  /** Pins `path` on `pane`; a file the pane already holds takes the new title and keeps its place. */
  pin(pane: string, path: string, title: string): PinnedDoc[] {
    const held = this.pins.findIndex((pin) => pin.pane === pane && samePinPath(pin.path, path));
    if (held === -1 && this.pins.filter((pin) => pin.pane === pane).length >= MAX_PINS_PER_PANE) throw new PinLimitError();
    const next = [...this.pins];
    if (held === -1) next.push({ pane, path, title, pinned_at: this.now().toISOString() });
    else next[held] = { ...next[held]!, title };
    this.write(next);
    return this.list(pane);
  }

  unpin(pane: string, path: string): PinnedDoc[] {
    const next = this.pins.filter((pin) => !(pin.pane === pane && samePinPath(pin.path, path)));
    if (next.length !== this.pins.length) this.write(next);
    return this.list(pane);
  }

  /**
   * Carries the pins of `from` to `to`, behind the ones `to` holds, and answers how many `from` held.
   * A file both hold stays once, as `to` has it.
   */
  move(from: string, to: string): number {
    const carried = this.pins.filter((pin) => pin.pane === from);
    if (carried.length === 0) return 0;
    const target = this.pins.filter((pin) => pin.pane === to);
    const fresh = carried.filter((pin) => !target.some((other) => samePinPath(other.path, pin.path))).map((pin) => ({ ...pin, pane: to }));
    this.write([...this.pins.filter((pin) => pin.pane !== from), ...fresh.slice(0, Math.max(0, MAX_PINS_PER_PANE - target.length))]);
    return carried.length;
  }

  /** herdr moved a pane under a new ID (#1503): its pins follow it. */
  moved(from: string, to: string): void {
    if (from === to || !this.pins.some((pin) => pin.pane === from)) return;
    this.write(this.pins.map((pin) => pin.pane === from ? { ...pin, pane: to } : pin));
  }

  /** Drops the pins of a pane that is gone and was pinned to more than a week ago. */
  prune(live: LivePanes): void {
    const oldest = this.now().getTime() - CLOSED_PANE_KEEP_MS;
    const next = this.pins.filter((pin) => live.has(pin.pane) || Date.parse(pin.pinned_at) >= oldest);
    if (next.length !== this.pins.length) this.write(next);
  }

  private write(pins: PinnedDoc[]): void {
    writeStateDocument(this.path, `${JSON.stringify({ pins })}\n`, this.damaged);
    this.damaged = false;
    this.pins = pins;
  }
}

export interface PinnedDocsDeps {
  store: PinnedDocsStore;
  /** herdr's panes now; a rejection is herdr not answering */
  panes: () => Promise<LivePanes>;
  /** whether `path` is a file, and its first heading when it is Markdown with one */
  describe?: (path: string) => Promise<{ file: boolean; heading: string | null }>;
}

async function describeFile(path: string): Promise<{ file: boolean; heading: string | null }> {
  try {
    if (!(await stat(path)).isFile()) return { file: false, heading: null };
  } catch { return { file: false, heading: null }; }
  if (!/\.(?:md|markdown|mdx)$/i.test(path)) return { file: true, heading: null };
  try {
    const handle = await open(path, "r");
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADING_READ_BYTES), 0, HEADING_READ_BYTES, 0);
      return { file: true, heading: pinHeading(buffer.subarray(0, bytesRead).toString("utf8")) };
    } finally { await handle.close(); }
  } catch { return { file: true, heading: null }; }
}

const NO_STORE = { "cache-control": "no-store" };
const reply = (body: unknown, status = 200) => jsonResponse(body, status, NO_STORE);
const refusal = (status: number, code: string, message: string) => reply({ error: { code, message } }, status);
const unknownPane = (pane: string) => refusal(404, "unknown_pane", `herdr has no pane ${pane}`);

export async function handlePinnedDocsRequest(request: Request, url: URL, readOnly: boolean, deps: PinnedDocsDeps): Promise<Response | null> {
  const { pathname } = url;
  if (pathname !== PINNED_DOCS_PATH && pathname !== PINNED_DOCS_MOVE_PATH) return null;
  setRequestRoute(pathname);
  if (readOnly) return refusal(403, "read_only", "this device can only watch");
  const { store } = deps;
  try {
    if (pathname === PINNED_DOCS_MOVE_PATH) {
      if (request.method !== "POST") return refusal(405, "method_not_allowed", "use POST");
      const raw = await readJsonObject(request);
      if (raw instanceof Response) return raw;
      const body = pinMoveBody(raw);
      if (body === null) return badRequest("invalid_body", "Send { from, to }: two different pane IDs");
      if (!(await deps.panes()).has(body.to)) return unknownPane(body.to);
      const moved = store.move(body.from, body.to);
      return reply({ moved, pins: store.list(body.to) });
    }
    if (request.method === "GET") {
      // the pins are this server's own: herdr is not asked, so a chat lists them while herdr is away
      return reply({ pins: store.list(url.searchParams.get("pane") ?? undefined) } satisfies PinnedDocsResponse);
    }
    if (request.method === "DELETE") {
      const pane = pinPaneId(url.searchParams.get("pane")), path = pinPath(url.searchParams.get("path"));
      if (pane === null || path === null) return badRequest("invalid_query", "Send ?pane=<pane ID>&path=<the pinned file>");
      return reply({ pins: store.unpin(pane, path) } satisfies PinnedDocsResponse);
    }
    if (request.method !== "POST") return refusal(405, "method_not_allowed", "use GET, POST or DELETE");
    const raw = await readJsonObject(request);
    if (raw instanceof Response) return raw;
    const body = pinBody(raw);
    if (body === null) return badRequest("invalid_body", "Send { pane, path, title? }");
    const live = await deps.panes();
    if (!live.has(body.pane)) return unknownPane(body.pane);
    const notAFile = () => badRequest("not_a_file", `${body.path} is not an existing file given by its absolute path`);
    if (!isAbsolute(body.path)) return notAFile();
    const path = resolve(body.path);
    const { file, heading } = await (deps.describe ?? describeFile)(path);
    if (!file) return notAFile();
    store.prune(live);
    try {
      return reply({ pins: store.pin(body.pane, path, body.title ?? heading ?? pinTitleFromPath(path)) } satisfies PinnedDocsResponse);
    } catch (error) {
      if (error instanceof PinLimitError) return conflictResponse("too_many_pins", error.message, NO_STORE);
      throw error;
    }
  } catch (error) { return errorResponse(error); }
}
