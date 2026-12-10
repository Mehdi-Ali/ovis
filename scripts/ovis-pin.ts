/**
 * ovis-pin: pins a file to an agent's chat in Ovis (shared/pinned-docs.ts). Local patch.
 * Run inside a herdr pane on the PC Ovis runs on: the pane is $HERDR_PANE_ID unless --pane names
 * another, and Ovis is asked over loopback, where a request is the local owner's.
 *
 *   ovis-pin <file> [--title "Device test plan"] [--pane <id>]
 *   ovis-pin --list [--pane <id> | --all]
 *   ovis-pin --remove <file> [--pane <id>]
 *   ovis-pin --move <old-pane> <new-pane>
 */
import { resolve } from "node:path";

import { PINNED_DOCS_MOVE_PATH, PINNED_DOCS_PATH, type PinnedDoc } from "../shared/pinned-docs.ts";

export const USAGE = `ovis-pin: pin a file to the top of an agent's chat in Ovis

  ovis-pin <file> [--title "..."] [--pane <id>]   pin (again: rename the pin)
  ovis-pin --list [--pane <id> | --all]           list a chat's pins, or every pin
  ovis-pin --remove <file> [--pane <id>]          unpin
  ovis-pin --move <old-pane> <new-pane>           carry a chat's pins to another pane (a relay)

The pane is $HERDR_PANE_ID unless --pane names another. Ovis is asked at
http://127.0.0.1:$OVIS_PORT (7317), or at --url / $OVIS_URL.`;

export type PinCommand =
  | { kind: "help" }
  | { kind: "pin"; url: string; pane: string; path: string; title: string | null }
  | { kind: "list"; url: string; pane: string | null }
  | { kind: "remove"; url: string; pane: string; path: string }
  | { kind: "move"; url: string; from: string; to: string };

type Env = Record<string, string | undefined>;

/** The command the arguments ask for, or the sentence that says what is wrong with them. */
export function parsePinArgs(argv: readonly string[], env: Env, cwd: string): PinCommand | { error: string } {
  const flags = new Map<string, string>();
  const words: string[] = [];
  type Mode = "pin" | "list" | "remove" | "move";
  let mode: Mode = "pin";
  let all = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (arg === "--list" || arg === "--remove" || arg === "--move") {
      if (mode !== "pin") return { error: "Use one of --list, --remove and --move" };
      mode = arg.slice(2) as Mode;
    } else if (arg === "--all") all = true;
    else if (arg === "--title" || arg === "--pane" || arg === "--url") {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0) return { error: `${arg} needs a value` };
      flags.set(arg.slice(2), value);
      index += 1;
    } else if (arg.startsWith("--")) return { error: `Unknown option ${arg}` };
    else words.push(arg);
  }
  const url = (flags.get("url") ?? env["OVIS_URL"] ?? `http://127.0.0.1:${env["OVIS_PORT"] || "7317"}`).replace(/\/+$/, "");
  const pane = flags.get("pane") ?? env["HERDR_PANE_ID"] ?? null;
  const noPane = "No pane: run this inside a herdr pane, or name one with --pane <id>";
  if (mode === "move") {
    if (words.length !== 2 || words[0] === words[1]) return { error: "--move takes two different panes: ovis-pin --move <old-pane> <new-pane>" };
    return { kind: "move", url, from: words[0]!, to: words[1]! };
  }
  if (mode === "list") {
    if (words.length > 0) return { error: "--list takes no file" };
    if (all) return { kind: "list", url, pane: null };
    return pane === null ? { error: `${noPane}, or list every pin with --all` } : { kind: "list", url, pane };
  }
  if (words.length !== 1) return { error: words.length === 0 ? "Name the file to pin" : "One file at a time" };
  if (pane === null) return { error: noPane };
  const path = resolve(cwd, words[0]!);
  return mode === "remove" ? { kind: "remove", url, pane, path } : { kind: "pin", url, pane, path, title: flags.get("title") ?? null };
}

export interface PinIo {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  out: (line: string) => void;
  err: (line: string) => void;
}

const row = (pin: PinnedDoc, withPane: boolean): string => `${withPane ? `${pin.pane}\t` : ""}${pin.title}\t${pin.path}`;

/** Runs one command; answers the exit status: 0 done, 1 Ovis refused or cannot be reached, 2 the arguments are wrong. */
export async function runPin(argv: readonly string[], env: Env, cwd: string, io: PinIo): Promise<number> {
  const command = parsePinArgs(argv, env, cwd);
  if ("error" in command) { io.err(`ovis-pin: ${command.error}`); io.err("ovis-pin --help shows the commands"); return 2; }
  if (command.kind === "help") { io.out(USAGE); return 0; }
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const base = `${command.url}${PINNED_DOCS_PATH}`;
  let response: Response;
  try {
    if (command.kind === "pin") response = await io.fetch(base, json({ pane: command.pane, path: command.path, ...(command.title === null ? {} : { title: command.title }) }));
    else if (command.kind === "list") response = await io.fetch(command.pane === null ? base : `${base}?pane=${encodeURIComponent(command.pane)}`);
    else if (command.kind === "remove") response = await io.fetch(`${base}?pane=${encodeURIComponent(command.pane)}&path=${encodeURIComponent(command.path)}`, { method: "DELETE" });
    else response = await io.fetch(`${command.url}${PINNED_DOCS_MOVE_PATH}`, json({ from: command.from, to: command.to }));
  } catch (error) {
    io.err(`ovis-pin: cannot reach Ovis at ${command.url} (${error instanceof Error ? error.message : String(error)})`);
    return 1;
  }
  let body: { pins?: PinnedDoc[]; moved?: number; error?: { code?: string; message?: string } } = {};
  try { body = await response.json() as typeof body; } catch { /* not JSON: the status says the rest */ }
  if (!response.ok || !Array.isArray(body.pins)) {
    // a 404 that is not about a pane is the dispatcher's: a server built before the route existed
    const reason = response.status === 404 && body.error?.code !== "unknown_pane" ? "this Ovis has no pinned docs: it runs a build from before the feature"
      : body.error?.message ?? `HTTP ${response.status}`;
    io.err(`ovis-pin: ${reason}`);
    return 1;
  }
  if (command.kind === "list") { for (const pin of body.pins) io.out(row(pin, command.pane === null)); return 0; }
  if (command.kind === "pin") {
    const pin = body.pins.find((candidate) => candidate.path === command.path) ?? body.pins[body.pins.length - 1];
    io.out(`Pinned "${pin?.title ?? command.path}" to ${command.pane} (${body.pins.length} pinned)`);
  } else if (command.kind === "remove") io.out(`Unpinned ${command.path} from ${command.pane} (${body.pins.length} pinned)`);
  else io.out(`Carried ${body.moved ?? 0} pinned ${body.moved === 1 ? "doc" : "docs"} from ${command.from} to ${command.to} (${body.pins.length} pinned there)`);
  return 0;
}

if (import.meta.main) {
  process.exit(await runPin(process.argv.slice(2), process.env, process.cwd(), {
    fetch: (url, init) => fetch(url, init),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  }));
}
