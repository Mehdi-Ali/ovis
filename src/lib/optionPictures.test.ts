import { describe, expect, it } from "bun:test";
import type { ConversationPart, ConversationTurn, InteractivePrompt } from "../../shared/protocol.ts";

import { keptPictures, optionPictures } from "./optionPictures.ts";

const prompt = (labels: (string | [string, string])[], more: Partial<InteractivePrompt> = {}): InteractivePrompt => ({
  id: "q", agent: "claude", kind: "question", title: "Charge", question: "Which one?", body: null,
  options: labels.map((label) => typeof label === "string" ? { label, description: null } : { label: label[0], description: label[1] }),
  multi_select: false, custom_option_index: null, ...more,
});
const said = (...parts: ConversationPart[]): ConversationTurn => ({ role: "assistant", ts: null, parts });
const text = (value: string): ConversationPart => ({ kind: "text", text: value });
const tool = (name: string, input: unknown, state: "ok" | "pending" = "ok"): ConversationPart =>
  ({ kind: "tool", name, summary: "", input: JSON.stringify(input), output: "", state });
const ask = (state: "ok" | "pending") => tool("AskUserQuestion", { questions: [{ question: "Before?", header: "Before", options: [{ label: "Red", description: "" }] }] }, state);

describe("pictures from the chat", () => {
  it("gives each option the image named after it, whatever the order, case and Recommended mark", () => {
    const turns = [said(text("Look:\n![second BAR](D:/pics/a.png)\n![Ring](<my pics/b.png> \"t\")"), tool("Bash", { command: "ls" }))];
    expect(optionPictures(prompt(["Ring (Recommended)", "Second bar", "Icon"]), turns)).toEqual({ sources: ["my pics/b.png", "D:/pics/a.png", null], words: null });
  });
  it("is null for a question without pictures, and for an approval", () => {
    expect(optionPictures(prompt(["Red", "Blue"]), [said(text("![A sheet](all.png)"))])).toBeNull();
    expect(optionPictures(prompt(["Red"], { kind: "approval" }), [said(text("![Red](r.png)"))])).toBeNull();
  });
  it("never takes a picture from before the last answered question or the user's last message", () => {
    expect(optionPictures(prompt(["Red"]), [said(text("![Red](old.png)"), ask("ok"), text("Next one."))])).toBeNull();
    expect(optionPictures(prompt(["Red"]), [said(text("![Red](old.png)")), { role: "user", ts: null, parts: [text("no")] }])).toBeNull();
    expect(optionPictures(prompt(["Red"]), [said(text("![Red](new.png)"), ask("pending"))])?.sources).toEqual(["new.png"]);
  });
  it("takes the last picture of a name, and none from code", () => {
    expect(optionPictures(prompt(["Red"]), [said(text("![Red](1.png)"), text("![Red](2.png)\n`![Red](3.png)`\n```md\n![Red](4.png)\n```"))])?.sources).toEqual(["2.png"]);
  });
  it("finds a label the terminal wrapped into the description", () => {
    expect(optionPictures(prompt([["Ring on the", "ground Easy to see"], "Ring"]), [said(text("![Ring on the ground](a.png) ![Ring](b.png)"))])?.sources).toEqual(["a.png", "b.png"]);
  });
  it("leaves the custom row out", () => {
    expect(optionPictures(prompt(["Red", "Type something."], { custom_option_index: 1 }), [said(text("![Type something.](a.png)"))])).toBeNull();
  });
});

describe("pictures from the screen", () => {
  it("reads what Claude's terminal draws for an image, joins a cut path, and leaves the other words", () => {
    const screen_words = "Two pictures.\nRed (D:/logbook/_Tasks/Features/ovis-question-\npictures/red.png)\nDark red (D:/x/dark.png)\n\nPick one.";
    expect(optionPictures(prompt(["Red", "Dark red"], { screen_words }), [])).toEqual({
      sources: ["D:/logbook/_Tasks/Features/ovis-question-pictures/red.png", "D:/x/dark.png"], words: "Two pictures.\n\nPick one.",
    });
  });
  it("keeps words that only name a file", () => {
    const screen_words = "I changed the icon (icon.png).\nRed (r.png)";
    expect(optionPictures(prompt(["Red"], { screen_words }), [])).toEqual({ sources: ["r.png"], words: "I changed the icon (icon.png)." });
    expect(optionPictures(prompt(["Red"], { screen_words: "See the icon (icon.png)." }), [])).toBeNull();
  });
  it("gives an option only the image that is named as it, not one whose name ends in its label", () => {
    const screen_words = "Red (r.png)\nBlue (b.png)\nRed vs blue (cmp.png)\nCurrent red (old.png)";
    expect(optionPictures(prompt(["Red", "Blue"], { screen_words }), [])).toEqual({ sources: ["r.png", "b.png"], words: "Red vs blue (cmp.png)\nCurrent red (old.png)" });
  });
  it("takes no remark in brackets for an image", () => {
    for (const screen_words of ["I like Red (it matches the old\nicon, see icon.png).", "Red (see icon.png)", "Red (see\nicon.png)"]) expect(optionPictures(prompt(["Red"], { screen_words }), [])).toBeNull();
  });
  it("takes a name the terminal wrapped, or listed, out of the words whole", () => {
    expect(optionPictures(prompt(["Ring on the ground far away", "Bar"], { screen_words: "Look:\nRing on the ground\nfar away (a.png)\n- Bar\n(D:/my pics/b.png)" }), []))
      .toEqual({ sources: ["a.png", "D:/my pics/b.png"], words: "Look:" });
  });
  it("gives a wrapped name to its own option when its last line is another one's label", () => {
    expect(optionPictures(prompt(["Ground", "Ring on the ground"], { screen_words: "Ground (g.png)\nRing on the\nground (r.png)" }), [])).toEqual({ sources: ["g.png", "r.png"], words: null });
    expect(optionPictures(prompt(["Red", "Blue"], { screen_words: "Red (r.png)\nThis is not the current\nred (old.png)" }), []))
      .toEqual({ sources: ["r.png", null], words: "This is not the current\nred (old.png)" });
  });
  it("finds a name after a lead-in or a comma, and one that starts with a number", () => {
    const read = (screen_words: string, labels = ["Red", "Blue"]) => optionPictures(prompt(labels, { screen_words }), []);
    expect(read("1. Red: Red (r.png)\n2. Blue: Blue (b.png)")).toEqual({ sources: ["r.png", "b.png"], words: null });
    expect(read("Here are the two: Red (r.png) Blue (b.png)")).toEqual({ sources: ["r.png", "b.png"], words: "Here are the two:" });
    expect(read("Red (r.png), Blue (b.png)")).toEqual({ sources: ["r.png", "b.png"], words: null });
    expect(read("1. Red (a.png)\n2. Blue (b.png)", ["1. Red", "2. Blue"])).toEqual({ sources: ["a.png", "b.png"], words: null });
  });
  it("finds a name wrapped inside a word in a script without spaces", () => {
    expect(optionPictures(prompt(["地面上的圆环"], { screen_words: "地面上\n的圆环 (a.png)" }), [])).toEqual({ sources: ["a.png"], words: null });
  });
  it("finds a path cut before its first folder, inside its ending, or before the closing bracket", () => {
    for (const cut of ["(_proces\ns/pictures/a.png)", "(_process/pictures/a.\npng)", "(_process/pictures/a.pn\ng)", "(_process/pictures/a.png\n)"]) {
      expect(optionPictures(prompt(["Red"], { screen_words: `- Red ${cut}` }), [])).toEqual({ sources: ["_process/pictures/a.png"], words: null });
    }
  });
  it("takes the picture on the screen over an older one in the chat", () => {
    const older = [said(text("![Red](old-r.png)\n![Blue](old-b.png)"))];
    expect(optionPictures(prompt(["Red", "Blue"], { screen_words: "Here are the new ones\nRed (r.png)\nBlue (b.png)" }), older)?.sources).toEqual(["r.png", "b.png"]);
  });
  it("finds a label and a path that hold brackets", () => {
    expect(optionPictures(prompt(["Icon (icon.png)", "B"], { screen_words: "Icon (icon.png) (a.png)\nB (b(1).png)" }), [])).toEqual({ sources: ["a.png", "b(1).png"], words: null });
    expect(optionPictures(prompt(["Ring [new]", "B"]), [said(text("![Ring [new]](a.png)\n![B](b(1).png)"))])?.sources).toEqual(["a.png", "b(1).png"]);
  });
  it("reads a long line of lead-ins without delay", () => {
    const started = performance.now();
    optionPictures(prompt(["Red", "Blue"], { screen_words: `${": ".repeat(5990)}Red (a.png)` }), []);
    expect(performance.now() - started).toBeLessThan(200);
  });
  it("has no words left when the reply was pictures only", () => {
    expect(optionPictures(prompt(["Red", "Blue"], { screen_words: "Red (r.png) Blue (b.png)" }), [])).toEqual({ sources: ["r.png", "b.png"], words: null });
  });
});

describe("keptPictures", () => {
  it("holds a question's pictures when a later read has fewer, and none for the next question", () => {
    const first = keptPictures(null, 1, { sources: ["a.png", null], words: null });
    expect(keptPictures(first, 1, null)?.sources).toEqual(["a.png", null]);
    expect(keptPictures(first, 1, { sources: [null, "b.png"], words: null })?.sources).toEqual(["a.png", "b.png"]);
    expect(keptPictures(first, 2, null)).toBeNull();
  });
});
