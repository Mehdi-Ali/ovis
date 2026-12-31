import { describe, expect, it } from "bun:test";
import type { ConversationTurn } from "../../shared/protocol.ts";
import { chatContext, repliesStillRead, ReplyContexts } from "./replyContext.ts";

const say = (text: string, ts: string | null): ConversationTurn => ({ role: "assistant", ts, parts: [{ kind: "text", text }] });
const compact = (ts: string): ConversationTurn => ({ role: "user", ts, parts: [{ kind: "compact", text: "summary" }] });
const chat = (history: string, ...turns: ConversationTurn[]) => chatContext("claude-transcript", history, turns);
const pointer = { text: "Old … words", history: "h1", reply: "t1" };

describe("what of the chat the agent still has", () => {
  it("holds a pointer while its reply is loaded and nothing was compacted after it", () => {
    const contexts = new ReplyContexts();
    expect(contexts.holds("p", pointer)).toBe(false);
    contexts.set("p", chat("h1", say("Old words", "t1")));
    expect(contexts.holds("p", pointer)).toBe(true);
    contexts.set("p", chat("h1", compact("t0"), say("Old words", "t1"), say("More", "t2")));
    expect(contexts.holds("p", pointer)).toBe(true);
    contexts.set("p", chat("h1", say("Old words", "t1"), compact("t2"), say("More", "t3")));
    expect(contexts.holds("p", pointer)).toBe(false);
    contexts.set("p", chat("h2", say("Old words", "t1")));
    expect(contexts.holds("p", pointer)).toBe(false);
    contexts.set("p", null);
    expect(contexts.holds("p", pointer)).toBe(false);
  });

  it("does not hold a pointer whose reply is not loaded: a compaction between may not be either", () => {
    const contexts = new ReplyContexts();
    contexts.set("p", chat("h1", say("Much later", "t9")));
    expect(contexts.holds("p", pointer)).toBe(false);
  });

  it("holds none from a sent /compact, /clear or /rewind until the chat shows what it did, or for ten minutes", () => {
    let now = 0;
    const contexts = new ReplyContexts(() => now);
    const before = chat("h1", say("Old words", "t1"));
    contexts.set("p", before);
    contexts.sent("p", "go on with /compact");
    expect(contexts.holds("p", pointer)).toBe(true);
    contexts.sent("p", "  /compact keep the plan");
    expect(contexts.holds("p", pointer)).toBe(false);
    contexts.set("p", null);
    contexts.set("p", chat("h1", say("Old words", "t1"), say("Still at work", "t2")));
    expect(contexts.holds("p", pointer)).toBe(false);
    contexts.set("p", chat("h1", say("Old words", "t1"), compact("t3"), say("New words", "t4")));
    expect(contexts.holds("p", { ...pointer, reply: "t4" })).toBe(true);
    contexts.sent("p", "/rewind");
    expect(contexts.holds("p", { ...pointer, reply: "t4" })).toBe(false);
    now = 10 * 60_000;
    expect(contexts.holds("p", { ...pointer, reply: "t4" })).toBe(true);
  });

  it("knows nothing of an agent whose compactions the chat does not show, or without a conversation", () => {
    expect(chatContext("codex-transcript", "h1", [say("a", "t1")])).toBeNull();
    expect(chatContext("claude-transcript", undefined, [say("a", "t1")])).toBeNull();
  });

  it("gives the replies for one the agent still has, and none for one from before a compaction", () => {
    const old = say("Old words", "t1"), late = say("New words", "t3");
    const turns = [old, compact("t2"), late];
    expect(repliesStillRead(turns, old)).toBeNull();
    expect(repliesStillRead(turns, late)).toEqual(["oldwords", "newwords"]);
    expect(repliesStillRead(turns, say("Not in the chat", "t1"))).toBeNull();
  });
});
