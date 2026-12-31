import type { ConversationResponse, ConversationTurn } from "../../shared/protocol.ts";
import { quoteKey } from "./quotePointer.ts";

/** What stands for a quote in a message, and the reply it points into: its conversation and its time. */
export interface QuotePointer { text: string; history: string; reply: string }

const isCompact = (turn: ConversationTurn): boolean => turn.parts.some((part) => part.kind === "compact");

/** The conversation an open chat has read. */
export interface ChatContext { history: string; turns: readonly ConversationTurn[] }

/**
 * Null where the chat cannot tell what the agent still has. Claude Code alone: Codex's compactions do not
 * reach the chat, and no other agent was tried with a pointer.
 */
export function chatContext(source: ConversationResponse["source"] | undefined, history: string | null | undefined, turns: readonly ConversationTurn[]): ChatContext | null {
  return source !== "claude-transcript" || history === null || history === undefined ? null : { history, turns };
}

const keys = new WeakMap<ConversationTurn, string>();
function keyOf(turn: ConversationTurn): string {
  let key = keys.get(turn);
  if (key === undefined) keys.set(turn, key = quoteKey(turn.parts.flatMap((part) => part.kind === "text" ? [part.text] : []).join("\n")));
  return key;
}

const readFrom = (turns: readonly ConversationTurn[], at: number): boolean => at >= 0 && !turns.slice(at).some(isCompact);

/** The `quoteKey` of every reply in `turns`, or null when `reply` was compacted since (or is not there). */
export function repliesStillRead(turns: readonly ConversationTurn[], reply: ConversationTurn): string[] | null {
  return readFrom(turns, turns.indexOf(reply)) ? turns.filter((turn) => turn.role === "assistant").map(keyOf) : null;
}

/** Commands that take replies from the agent, some time before the chat shows it. */
const FORGETS = /^\s*\/(?:compact|clear|rewind)(?:\s|$)/;
const FORGET_MS = 10 * 60_000;
const stateOf = ({ history, turns }: ChatContext): string => `${history} ${turns.filter(isCompact).at(-1)?.ts ?? "-"}`;

/** What the agent of each pane still has, by the pane's `paneStorageId`: a message is written against it as it is sent. */
export class ReplyContexts {
  private chats = new Map<string, ChatContext>();
  private forgetting = new Map<string, { state: string; until: number }>();
  constructor(private now: () => number = Date.now) {}
  /** The chat's last read; null while it is closed, hidden or cut off. */
  set(paneKey: string, chat: ChatContext | null): void {
    if (chat === null) { this.chats.delete(paneKey); return; }
    this.chats.set(paneKey, chat);
    const waiting = this.forgetting.get(paneKey);
    if (waiting !== undefined && waiting.state !== stateOf(chat)) this.forgetting.delete(paneKey);
  }
  /** `text` went to the agent: after a command that makes it forget, no pointer holds until the chat shows what it did. */
  sent(paneKey: string, text: string): void {
    const chat = this.chats.get(paneKey);
    if (chat !== undefined && FORGETS.test(text)) this.forgetting.set(paneKey, { state: stateOf(chat), until: this.now() + FORGET_MS });
  }
  /** Whether the agent still has the reply `pointer` points into. A reply that is not loaded counts as gone. */
  holds(paneKey: string, pointer: QuotePointer): boolean {
    const chat = this.chats.get(paneKey);
    if (chat === undefined || chat.history !== pointer.history || (this.forgetting.get(paneKey)?.until ?? 0) > this.now()) return false;
    return readFrom(chat.turns, chat.turns.findIndex((turn) => turn.role === "assistant" && turn.ts === pointer.reply));
  }
}

export const replyContexts = new ReplyContexts();
