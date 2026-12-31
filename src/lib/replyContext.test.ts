import { describe, expect, it } from "bun:test";
import type { ConversationTurn } from "../../shared/protocol.ts";
import { replyContext, replyContexts, repliesStillRead } from "./replyContext.ts";

const say = (text: string): ConversationTurn => ({ role: "assistant", ts: null, parts: [{ kind: "text", text }] });
const compact = (ts: string): ConversationTurn => ({ role: "user", ts, parts: [{ kind: "compact", text: "summary" }] });

describe("what of the chat the agent still has", () => {
  it("changes with a compaction and with another conversation, and not with a reply", () => {
    const start = replyContext("claude-transcript", "h1", [say("a")]);
    expect(start).not.toBeNull();
    expect(replyContext("claude-transcript", "h1", [say("a"), say("b")])).toBe(start);
    expect(replyContext("claude-transcript", "h2", [say("a")])).not.toBe(start);
    const once = replyContext("claude-transcript", "h1", [say("a"), compact("t1")]);
    expect(once).not.toBe(start);
    expect(replyContext("claude-transcript", "h1", [say("a"), compact("t1"), say("b"), compact("t2")])).not.toBe(once);
  });

  it("is unknown for an agent whose compactions the chat does not show, or without a conversation", () => {
    expect(replyContext("codex-transcript", "h1", [say("a")])).toBeNull();
    expect(replyContext("claude-transcript", undefined, [say("a")])).toBeNull();
  });

  it("gives the replies for one the agent still has, and none for one from before a compaction", () => {
    const old = say("Old words"), late = say("New words");
    const turns = [old, compact("t1"), late];
    expect(repliesStillRead(turns, old)).toBeNull();
    expect(repliesStillRead(turns, late)).toEqual(["oldwords", "newwords"]);
    expect(repliesStillRead(turns, say("Not in the chat"))).toBeNull();
  });

  it("forgets a pane whose chat is gone", () => {
    replyContexts.set("p", "h1 -");
    expect(replyContexts.read("p")).toBe("h1 -");
    replyContexts.set("p", null);
    expect(replyContexts.read("p")).toBeNull();
  });
});
