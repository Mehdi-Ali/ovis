import type { ConversationResponse, ConversationTurn } from "../../shared/protocol.ts";
import { quoteKey } from "./quotePointer.ts";

const compactOf = (turn: ConversationTurn): boolean => turn.parts.some((part) => part.kind === "compact");

/**
 * Names what the agent has of its conversation: it changes when the conversation is compacted or is
 * another one. Null where that is not known. Claude Code alone: Codex's compactions do not reach the
 * chat, and no other agent was tried with a pointer.
 */
export function replyContext(source: ConversationResponse["source"] | undefined, historyId: string | null | undefined, turns: readonly ConversationTurn[]): string | null {
  if (source !== "claude-transcript" || historyId === null || historyId === undefined) return null;
  const last = turns.filter(compactOf).at(-1);
  return `${historyId} ${last === undefined ? "-" : last.ts ?? "?"}`;
}

const keys = new WeakMap<ConversationTurn, string>();
function keyOf(turn: ConversationTurn): string {
  let key = keys.get(turn);
  if (key === undefined) keys.set(turn, key = quoteKey(turn.parts.flatMap((part) => part.kind === "text" ? [part.text] : []).join("\n")));
  return key;
}

/** The `quoteKey` of every reply in `turns`, or null when `reply` was compacted since (or is not there). */
export function repliesStillRead(turns: readonly ConversationTurn[], reply: ConversationTurn): string[] | null {
  const at = turns.indexOf(reply);
  if (at < 0 || turns.slice(at).some(compactOf)) return null;
  return turns.filter((turn) => turn.role === "assistant").map(keyOf);
}

const current = new Map<string, string>();
/** The `replyContext` of each pane whose chat is open, by its `paneStorageId`: a message is written against it as it is sent. */
export const replyContexts = {
  read: (paneKey: string): string | null => current.get(paneKey) ?? null,
  set: (paneKey: string, context: string | null): void => { if (context === null) current.delete(paneKey); else current.set(paneKey, context); },
};
