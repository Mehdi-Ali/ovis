/**
 * Docs pinned to an agent's chat (local patch): a session, or the owner, pins a file and the chat
 * of that pane shows it as a chip above the transcript until it is unpinned.
 * GET /api/pinned-docs?pane= lists a pane's pins, POST pins, DELETE ?pane=&path= unpins, and
 * POST /api/pinned-docs/move carries a pane's pins to another pane (a session relaying to a fresh
 * one). A request from this PC's loopback is the local owner, so a session in a pane needs no
 * credential: `scripts/ovis-pin.mjs` wraps the calls.
 */
export interface PinnedDoc {
  /** herdr's pane ID on this PC */
  pane: string;
  /** absolute, as this PC's file system spells it */
  path: string;
  title: string;
  /** ISO time */
  pinned_at: string;
}

export interface PinnedDocsResponse { pins: PinnedDoc[] }

export const PINNED_DOCS_PATH = "/api/pinned-docs";
export const PINNED_DOCS_MOVE_PATH = "/api/pinned-docs/move";
export const MAX_PINS_PER_PANE = 8;
export const MAX_PIN_TITLE = 120;
const MAX_PIN_PATH = 1024;
const MAX_PANE_ID = 300;

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;

export const pinPaneId = (value: unknown): string | null => text(value, MAX_PANE_ID) ? value : null;
export const pinPath = (value: unknown): string | null => text(value, MAX_PIN_PATH) ? value : null;

/** One line, trimmed, at most MAX_PIN_TITLE characters; null when nothing is left. */
export function pinTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const line = value.replace(/\s+/g, " ").trim();
  if (line.length === 0) return null;
  return line.length > MAX_PIN_TITLE ? `${line.slice(0, MAX_PIN_TITLE - 1).trimEnd()}…` : line;
}

/** The body of a POST /api/pinned-docs: `{ pane, path, title? }`. A title that is not text is a refusal, not no title. */
export function pinBody(raw: unknown): { pane: string; path: string; title: string | null } | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { pane, path, title } = raw as Record<string, unknown>;
  const paneId = pinPaneId(pane), file = pinPath(path);
  if (paneId === null || file === null) return null;
  if (title !== undefined && title !== null && typeof title !== "string") return null;
  return { pane: paneId, path: file, title: pinTitle(title) };
}

/** The body of a POST /api/pinned-docs/move: `{ from, to }`, two different panes. */
export function pinMoveBody(raw: unknown): { from: string; to: string } | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { from, to } = raw as Record<string, unknown>;
  const source = pinPaneId(from), target = pinPaneId(to);
  return source === null || target === null || source === target ? null : { from: source, to: target };
}

/** The file's name without its folder or a Markdown extension: what a pin is called when nothing names it. */
export function pinTitleFromPath(path: string): string {
  const name = path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path;
  const bare = name.replace(/\.(?:md|markdown|mdx)$/i, "");
  return pinTitle(bare.length > 0 ? bare : name) ?? path;
}

/** The first `# ` heading in the opening of a Markdown file, or null. */
export function pinHeading(markdown: string): string | null {
  let fenced = false;
  for (const line of markdown.split(/\r?\n/, 200)) {
    if (/^\s*(?:```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const heading = /^#\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) return pinTitle(heading[1]!.replace(/[*_`]/g, ""));
  }
  return null;
}

/**
 * Are two spellings one file? Slashes either way; a path that starts with a drive letter or a
 * share is Windows', where case does not tell files apart.
 */
export function samePinPath(a: string, b: string): boolean {
  const spell = (path: string): string => {
    const slashed = path.replace(/\\/g, "/").replace(/\/+$/, "");
    return /^(?:[a-z]:|\/\/)/i.test(slashed) ? slashed.toLowerCase() : slashed;
  };
  return spell(a) === spell(b);
}
