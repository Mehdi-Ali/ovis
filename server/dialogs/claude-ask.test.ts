import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { InteractivePrompt } from "../../shared/protocol.ts";
import { answerKeys, parseInteractivePrompt } from "../prompt.ts";
import { claudeTabsShown } from "./claude.ts";
import { ANSI_RE, parsedByPublicPrompt } from "./shared.ts";

/**
 * Claude Code 2.1.341's AskUserQuestion panel, recorded through herdr's pane.read on Windows (fixtures named
 * by state and pane width; `.ansi` is the visible screen with its colors, which alone say which tab is shown)
 */
const ask = (state: string, width: number, ext: "txt" | "ansi" = "txt"): string =>
  readFileSync(new URL(`../fixtures/claude-ask-2.1.341-${state}-${width}.${ext}`, import.meta.url), "utf8");

const card = (state: string, width = 137, ext: "txt" | "ansi" = "txt"): InteractivePrompt | null => parseInteractivePrompt("claude", ask(state, width, ext));

const labels = (prompt: InteractivePrompt | null) => prompt?.options.map((option) => option.label);

const keys = (...names: string[]) => names.map((name) => ({ keys: [name] }));

describe("Claude Code 2.1.341's question panel (Ask · header)", () => {
  test("reads one question as a question card, its header the title", () => {
    const prompt = card("single");
    expect(prompt).toMatchObject({
      agent: "claude", kind: "question", title: "Fruit", question: "Which fruit should the fixture use for the smoke test?",
      multi_select: false, custom_option_index: 3,
    });
    expect(prompt?.fallback).toBeUndefined();
    expect(prompt?.options).toEqual([
      { label: "Apple", description: "Crisp and red, the default choice" },
      { label: "Banana", description: "Soft and yellow" },
      { label: "Cherry", description: "Small and sweet" },
    ]);
    expect(parsedByPublicPrompt.get(prompt!)?.responder).toBe("claude-question");
    // this layout has no "Chat about this" row and no preview notes
    expect(prompt?.can_chat_about).toBeUndefined();
    expect(prompt?.accepts_notes).toBeUndefined();
  });

  test("picks an option with the arrows and Enter, and types an answer into the last row", () => {
    const prompt = card("single")!;
    expect(answerKeys(prompt, { option_index: 0 })).toEqual(keys("enter"));
    expect(answerKeys(prompt, { option_index: 2 })).toEqual(keys("down", "down", "enter"));
    expect(answerKeys(prompt, { custom_text: "Durian" })).toEqual([...keys("down", "down", "down"), { text: "Durian" }, ...keys("enter")]);
  });

  test("is the same card wherever the cursor stands, the typed-answer row included", () => {
    const first = card("single")!;
    for (const state of ["single-on-custom", "single-custom-typed"]) {
      const prompt = card(state)!;
      expect(prompt, state).not.toBeNull();
      expect(prompt.id, state).toBe(first.id);
      expect(parsedByPublicPrompt.get(prompt)?.selectedIndex, state).toBe(3);
      expect(labels(prompt), state).toEqual(["Apple", "Banana", "Cherry"]);
    }
    expect(answerKeys(card("single-on-custom")!, { option_index: 1 })).toEqual(keys("up", "up", "enter"));
  });

  test("empties a draft left in the typed-answer row before typing the answer", () => {
    const prompt = card("single-custom-typed")!;
    expect(answerKeys(prompt, { custom_text: "Elderberry" })).toEqual([...keys("ctrl+k", "ctrl+u"), { text: "Elderberry" }, ...keys("enter")]);
    const parsed = parsedByPublicPrompt.get(prompt)!;
    expect(parsed.customEditorMatches?.({ prompt: parsed, text: "Durian fruit" }, "submit")).toBe(true);
    expect(parsed.customEditorMatches?.({ prompt: parsed, text: "Durian" }, "submit")).toBe(false);
  });

  test("matches a long typed answer the pane wrapped under its row, at both widths", () => {
    const text = "A refurbished tablet that my cousin lent me last spring, the one with the cracked corner and a keyboard case, which only shows the problem when it is charging and the screen is rotated to landscape";
    for (const [width, ext] of [[137, "txt"], [41, "txt"]] as const) {
      const prompt = card("long-custom", width, ext)!;
      expect(prompt, String(width)).not.toBeNull();
      expect(labels(prompt), String(width)).toEqual(["Phone", "Laptop"]);
      const parsed = parsedByPublicPrompt.get(prompt)!;
      expect(parsed.customEditorMatches?.({ prompt: parsed, text }, "submit"), String(width)).toBe(true);
      expect(parsed.customEditorMatches?.({ prompt: parsed, text: `${text} and more` }, "submit"), String(width)).toBe(false);
    }
  });

  test("shows Claude's own words drawn over the panel", () => {
    expect(card("words")?.screen_words).toBe("I compared a sidebar layout and a tabs layout for the settings page. Both fit, so the choice is yours.");
    expect(card("words")).toMatchObject({ title: "Layout", question: "Which layout should the settings page use?" });
    expect(card("single")?.screen_words).toBeUndefined();
  });

  test("takes no panel with later output under its hint for an open question", () => {
    expect(parseInteractivePrompt("claude", `${ask("single", 137)}\n● Answered Claude's questions:\n  ⎿  · Which fruit? → Apple\n`)).toBeNull();
    expect(parseInteractivePrompt("claude", ask("single", 137).replace("Ask · Fruit", "Notes · Fruit"))).toBeNull();
  });
});

describe("Claude Code 2.1.341's multiple choice", () => {
  test("reads the checkboxes, and offers a typed answer beside them", () => {
    const prompt = card("multi");
    expect(prompt).toMatchObject({ kind: "question", title: "Toppings", question: "Which toppings should the fixture pizza have?", multi_select: true, custom_option_index: 4 });
    expect(prompt?.options).toEqual([
      { label: "Mushrooms", description: "Earthy" }, { label: "Olives", description: "Salty" },
      { label: "Peppers", description: "Sweet and crunchy" }, { label: "Onions", description: "Sharp" },
    ]);
    expect(parsedByPublicPrompt.get(prompt!)?.checkedOptionIndices).toEqual([]);
    expect(parsedByPublicPrompt.get(card("multi-checked")!)?.checkedOptionIndices).toEqual([0, 2]);
    expect(card("multi-checked")?.id).toBe(prompt!.id);
  });

  test("ticks with space and sends from the Submit row, which this layout draws under the rows", () => {
    // no review follows one question: Enter on Submit sends the ticks (measured on 2.1.341)
    expect(answerKeys(card("multi")!, { option_indices: [1, 3] })).toEqual(keys("down", "space", "down", "down", "space", "down", "down", "enter"));
    // rows 1 and 3 are ticked and the cursor is on row 3: only the difference is toggled
    expect(answerKeys(card("multi-checked")!, { option_indices: [0, 1] })).toEqual(keys("up", "space", "down", "space", "down", "down", "down", "enter"));
    expect(answerKeys(card("multi-checked")!, { option_indices: [0, 2] })).toEqual(keys("down", "down", "down", "enter"));
  });

  test("reads the cursor on the typed-answer row and on Submit as the same card", () => {
    const first = card("multi")!;
    for (const [state, at] of [["multi-on-custom", 4], ["multi-custom-typed", 4], ["multi-on-submit", 5]] as const) {
      const prompt = card(state)!;
      expect(prompt, state).not.toBeNull();
      expect(prompt.id, state).toBe(first.id);
      expect(parsedByPublicPrompt.get(prompt)?.selectedIndex, state).toBe(at);
    }
    // rows 1 and 3 are ticked there: row 3 is unticked on the way back down to Submit
    expect(answerKeys(card("multi-on-submit")!, { option_indices: [0] })).toEqual(keys("up", "up", "up", "space", "down", "down", "down", "enter"));
  });

  test("types an answer into its row, then sends from Submit", () => {
    expect(answerKeys(card("multi")!, { custom_text: "Pineapple" })).toEqual([...keys("down", "down", "down", "down"), { text: "Pineapple" }, ...keys("down", "enter")]);
    const typed = parsedByPublicPrompt.get(card("multi-custom-typed")!)!;
    expect(typed.customEditorMatches?.({ prompt: typed, text: "Pineapple" }, "editor")).toBe(true);
    expect(typed.customEditorMatches?.({ prompt: typed, text: "Pineapple" }, "submit")).toBe(false);
    const submit = parsedByPublicPrompt.get(card("multi-on-submit")!)!;
    expect(submit.customEditorMatches?.({ prompt: submit, text: "Pineapple" }, "submit")).toBe(true);
  });
});

describe("Claude Code 2.1.341's several questions (Ask  tab  tab  Submit)", () => {
  test("names the tab its colors show, and offers the others as steps", () => {
    const prompt = card("tabs-q1", 137, "ansi");
    expect(prompt).toMatchObject({ kind: "question", title: "Device · 1 of 3", question: "Which device shows the problem?", multi_select: false, custom_option_index: 2 });
    expect(labels(prompt)).toEqual(["Phone", "Laptop"]);
    expect(prompt?.steps).toEqual([
      { label: "Device", answered: false, current: true },
      { label: "Symptoms", answered: false, current: false, can_navigate: true },
      { label: "Urgency", answered: false, current: false, can_navigate: true },
      { label: "Submit", answered: false, current: false, can_navigate: true },
    ]);
    expect(prompt?.can_step_back).toBeUndefined();
    expect(parsedByPublicPrompt.get(prompt!)?.claudeTabs?.index).toBe(0);
  });

  test("reads the second tab, a multiple choice that goes on from its Next row", () => {
    const prompt = card("tabs-q2", 137, "ansi");
    expect(prompt).toMatchObject({ title: "Symptoms · 2 of 3", question: "Which symptoms do you see?", multi_select: true, custom_option_index: 3, can_step_back: true });
    expect(prompt?.steps?.map((step) => [step.label, step.answered, step.current])).toEqual([
      ["Device", true, false], ["Symptoms", false, true], ["Urgency", false, false], ["Submit", false, false],
    ]);
    expect(answerKeys(prompt!, { option_indices: [0, 2] })).toEqual(keys("space", "down", "down", "space", "down", "down", "enter"));
    expect(parsedByPublicPrompt.get(card("tabs-q2-on-next")!)?.selectedIndex).toBe(4);
  });

  test("reads a long question drawn behind a bar as one line", () => {
    const prompt = card("tabs-q3", 137, "ansi");
    expect(prompt).toMatchObject({
      title: "Urgency · 3 of 3",
      question: "How urgent is the fix for the fixture, given that this question is deliberately long enough to wrap over more than one line of a normal terminal pane so the wrapped layout is captured too?",
    });
    expect(labels(prompt)).toEqual(["Now", "Later"]);
  });

  test("shows the answer already given on a tab gone back to, not as part of its label", () => {
    const back = card("tabs-back-q3", 137, "ansi");
    expect(back?.options[0]).toEqual({ label: "Now", description: "Drop everything" });
    expect(back?.default_option_index).toBe(0);
    expect(back?.steps?.map((step) => step.answered)).toEqual([true, true, true, false]);
    // the same question, answered or not, is the same card
    expect(card("tabs-back-q3")?.options).toEqual(card("tabs-q3")!.options);
    const typed = card("tabs-back-q1-custom");
    expect(labels(typed)).toEqual(["Phone", "Laptop"]);
    expect(typed?.default_custom_text).toBe("Tablet");
    expect(typed?.default_option_index).toBeUndefined();
    expect(card("long-back-q1")?.default_custom_text).toBe("A refurbished tablet that my cousin lent me last spring, the one with the cracked corner and a keyboard case, which only shows the problem when it is charging and the screen is rotated to landscape");
    expect(parsedByPublicPrompt.get(card("tabs-back-q2")!)?.checkedOptionIndices).toEqual([0]);
  });

  test("without colors reads the question, with no steps to move by", () => {
    const prompt = card("tabs-q1");
    expect(prompt).toMatchObject({ kind: "question", question: "Which device shows the problem?" });
    expect(labels(prompt)).toEqual(["Phone", "Laptop"]);
    expect(prompt?.steps).toBeUndefined();
  });

  test("offers no move between tabs while the cursor is in the typed-answer row, where the arrows move in the text", () => {
    // the plain screens carry no colors: the bar is read with the first tab lit, as the panel showed it
    const lit = (state: string): InteractivePrompt | null => parseInteractivePrompt("claude", ask(state, 137).replace("Ask  Device ", "Ask \u001b[1m\u001b[7m Device \u001b[0m"));
    expect(lit("tabs-q1")?.steps?.some((step) => step.can_navigate)).toBe(true);
    for (const state of ["tabs-q1-on-custom", "tabs-q1-custom-typed"]) {
      const prompt = lit(state);
      expect(prompt?.title, state).toBe("Device · 1 of 3");
      expect(prompt?.steps?.some((step) => step.can_navigate), state).toBe(false);
      expect(prompt?.id, state).toBe(lit("tabs-q1")!.id);
    }
  });

  test("reads the bar a narrow pane wraps onto two lines, and the hint it shortens", () => {
    const first = card("tabs-q1", 41, "ansi");
    expect(first).toMatchObject({ title: "Device · 1 of 4", question: "Which device shows the problem?" });
    expect(first?.options).toEqual([
      { label: "Phone", description: "Android or iOS, whichever the fixture user happens to hold" },
      { label: "Laptop", description: "Windows or Mac" },
    ]);
    expect(first?.steps?.map((step) => step.label)).toEqual(["Device", "Symptoms", "Urgency", "Reporter", "Submit"]);
    const fourth = card("tabs-q4", 41, "ansi");
    expect(fourth).toMatchObject({ title: "Reporter · 4 of 4", question: "Who reported it?", can_step_back: true });
    expect(fourth?.steps?.map((step) => [step.answered, step.current])).toEqual([[true, false], [true, false], [true, false], [false, true], [false, false]]);
    expect(card("tabs-q3", 41)?.question).toBe("How urgent is the fix for the fixture, given that this question is deliberately long enough to wrap?");
    expect(card("tabs-q2", 41)).toMatchObject({ multi_select: true, question: "Which symptoms do you see?" });
    expect(parsedByPublicPrompt.get(card("tabs-q2-on-next", 41)!)?.selectedIndex).toBe(4);
    expect(parsedByPublicPrompt.get(card("tabs-q1-on-custom", 41)!)?.selectedIndex).toBe(2);
  });

  test("the colored screen reads as the plain one does, so its colors can be trusted", () => {
    const plain = (text: string): string => text.replace(ANSI_RE, "").split(/\r?\n/).map((line) => line.trimEnd()).join("\n").trimEnd();
    for (const [state, width] of [["tabs-q1", 137], ["tabs-q2", 137], ["tabs-review", 137], ["tabs-q1", 41], ["tabs-q4", 41]] as const) {
      expect(plain(ask(state, width, "ansi")), `${state} ${width}`).toBe(plain(ask(state, width)));
      expect(claudeTabsShown(ask(state, width)), `${state} ${width}`).toBe(true);
    }
    expect(claudeTabsShown(ask("single", 137))).toBe(false);
    expect(claudeTabsShown("←  ☒ Route  ☐ Author  ✔ Submit  →")).toBe(true);
  });
});

describe("Claude Code 2.1.341's review of several answers", () => {
  test("reads each header with its answer, over Submit answers and Cancel", () => {
    const prompt = card("tabs-review", 137, "ansi");
    expect(prompt).toMatchObject({ kind: "menu", title: "Review your answers", question: "Ready to submit your answers?", custom_option_index: null, can_step_back: true });
    expect(labels(prompt)).toEqual(["Submit answers", "Cancel"]);
    expect(prompt?.answers).toEqual([
      { question: "Device", answer: "Phone" }, { question: "Symptoms", answer: "Slow" }, { question: "Urgency", answer: "Now" },
    ]);
    expect(prompt?.body).toBeNull();
    expect(parsedByPublicPrompt.get(prompt!)?.responder).toBe("claude-submit");
    expect(prompt?.steps?.map((step) => [step.label, step.current])).toEqual([["Device", false], ["Symptoms", false], ["Urgency", false], ["Submit", true]]);
    expect(answerKeys(prompt!, { option_index: 0 })).toEqual(keys("enter"));
    expect(answerKeys(prompt!, { option_index: 1 })).toEqual(keys("down", "enter"));
  });

  test("says which questions have no answer yet", () => {
    expect(card("review-unanswered")?.answers).toEqual([{ question: "Device", answer: null }, { question: "Symptoms", answer: null }]);
    expect(card("review-multi")?.answers).toEqual([{ question: "Device", answer: null }, { question: "Symptoms", answer: "Slow, Crash" }]);
    expect(card("tabs-review-custom")?.answers?.[0]).toEqual({ question: "Device", answer: "Tablet" });
  });

  test("joins an answer the pane wrapped under its header, at both widths", () => {
    const answer = "A refurbished tablet that my cousin lent me last spring, the one with the cracked corner and a keyboard case, which only shows the problem when it is charging and the screen is rotated to landscape";
    for (const width of [137, 41]) {
      const prompt = card("long-review", width);
      expect(prompt?.answers, String(width)).toEqual([{ question: "Device", answer }, { question: "Symptoms", answer: "Slow, Crash" }]);
      expect(labels(prompt), String(width)).toEqual(["Submit answers", "Cancel"]);
    }
    expect(card("tabs-review", 41)?.answers?.map((item) => item.answer)).toEqual(["Phone", "Slow", "Now", "Customer"]);
  });

  test("takes no answered review above later output for an open one", () => {
    expect(parseInteractivePrompt("claude", `${ask("tabs-review", 137)}\n● Answered Claude's questions:\n`)).toBeNull();
  });
});
