/**
 * The picture an agent drew for each option of its question. The question tools have no picture
 * field, so an agent shows them as markdown images in its words before the question, each with the
 * option's label as its alt text: `![Ring on the ground](pictures/ring.png)`.
 */
import type { ConversationTurn, InteractivePrompt } from "../../shared/protocol.ts";

import { askedQuestions } from "../../shared/askQuestions.ts";

const IMAGE_RE = /!\[([^\]\n]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"\n]*")?\s*\)/g;
const CODE_RE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))|`[^`\n]*`/gm;
/** how Claude Code's terminal draws a markdown image: `Ring on the ground (pictures/ring.png)` */
const DRAWN_RE = /\(([^()]+?\.(?:png|jpe?g|gif|webp|svg|avif|bmp))\)/gi;
/** a path that says where it starts: only such a one may hold a space, a remark in brackets holds them too */
const PLACED_RE = /^(?:[A-Za-z]:[\\/]|file:|[/~\\]|\.{1,2}[\\/])/;
const MARKER_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;
/** the most line breaks looked for inside an image's name */
const WRAPPED_LINES = 4;
/** the most words of a description tried as the end of a label the terminal wrapped */
const WRAPPED_WORDS = 8;

const plain = (text: string): string => text.replace(/\(recommended\)/gi, " ").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * What an option's picture may be called: its label, and its label with the first words of its
 * description, since a label the terminal wrapped is read with its end in the description.
 */
function namesOf(option: InteractivePrompt["options"][number]): string[] {
  const label = plain(option.label);
  if (label === "") return [];
  const words = option.description === null ? [] : plain(option.description).split(" ").slice(0, WRAPPED_WORDS);
  return [label, ...words.map((_, index) => `${label} ${words.slice(0, index + 1).join(" ")}`)];
}

/** the option a picture's name is for: the exact label first, then a wrapped one */
function optionNamed(names: readonly string[][], matches: (name: string) => boolean): number {
  let found = -1;
  let length = 0;
  for (const pick of [(all: string[]) => all.slice(0, 1), (all: string[]) => all.slice(1)]) {
    names.forEach((all, index) => {
      for (const name of pick(all)) if (name.length > length && matches(name)) { found = index; length = name.length; }
    });
    if (found >= 0) return found;
  }
  return found;
}

/**
 * The option an image drawn right after `before` is for, and where its name starts there. The name
 * is all that stands on the image's own line, or on the lines a narrow pane wrapped it over: words
 * that only end in a label, `Red vs blue (all.png)`, name no option.
 */
function drawnName(names: readonly string[][], before: string): { index: number; start: number } | null {
  let start = before.length;
  for (let lines = 0; lines <= WRAPPED_LINES && start > 0; lines += 1) {
    start = before.lastIndexOf("\n", start - 1) + 1;
    const name = plain(before.slice(start).replace(MARKER_RE, ""));
    const index = name === "" ? -1 : optionNamed(names, (candidate) => candidate === name);
    if (index >= 0) return { index, start };
    // the search goes on over the line break before this line
    start = Math.max(0, start - 1);
  }
  return null;
}

/** The agent's words since the user last spoke or answered a question, oldest first. */
function wordsBefore(turns: readonly ConversationTurn[]): string[] {
  const words: string[] = [];
  for (let at = turns.length - 1; at >= 0 && turns[at]!.role === "assistant"; at -= 1) {
    const { parts } = turns[at]!;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const part = parts[index]!;
      if (part.kind === "text") { if (part.failed !== true) words.unshift(part.text); }
      else if (part.kind === "tool" && part.state !== "pending") {
        let input: unknown = null;
        try { input = JSON.parse(part.input); } catch { /* cut arguments: not a question that can be read */ }
        if (askedQuestions(part.name, input) !== null) return words;
      }
    }
  }
  return words;
}

export interface OptionPictures {
  /** by option index: the image's address as the agent wrote it */
  sources: (string | null)[];
  /** the prompt's `screen_words` without the pictures read from them, null when nothing else is left */
  words: string | null;
}

/** Null when no option has a picture: the question is then drawn as any other. */
export function optionPictures(prompt: InteractivePrompt, turns: readonly ConversationTurn[]): OptionPictures | null {
  if (prompt.kind !== "question") return null;
  const names = prompt.options.map((option, index) => index === prompt.custom_option_index ? [] : namesOf(option));
  const sources: (string | null)[] = prompt.options.map(() => null);
  for (const text of wordsBefore(turns)) {
    for (const [, alt, bracketed, bare] of text.replace(CODE_RE, " ").matchAll(IMAGE_RE)) {
      const name = plain(alt!);
      const index = optionNamed(names, (candidate) => candidate === name);
      if (index >= 0) sources[index] = (bracketed ?? bare)!;
    }
  }
  // the reply that asks is not in Claude's session file until the answer: its pictures are on the screen only
  let words = prompt.screen_words ?? null;
  if (words !== null) {
    let kept = "";
    let offset = 0;
    for (const match of words.matchAll(DRAWN_RE)) {
      // the terminal cuts a long path at the pane's edge
      const path = match[1]!.replace(/\s*\n\s*/g, "");
      const before = words.slice(offset, match.index);
      const named = /\s/.test(path) && !PLACED_RE.test(path) ? null : drawnName(names, before);
      if (named === null) continue;
      sources[named.index] = path;
      kept += before.slice(0, named.start);
      offset = match.index + match[0].length;
    }
    kept += words.slice(offset);
    words = kept.replace(/\n{3,}/g, "\n\n").trim() || null;
  }
  return sources.some((source) => source !== null) ? { sources, words } : null;
}

export interface KeptPictures { asked: number; sources: readonly (string | null)[] }

/**
 * A question keeps the pictures once found for it: its words leave the screen, and its reply the
 * last page of the chat, while it still waits. `asked` tells one asking from the next.
 */
export function keptPictures(kept: KeptPictures | null, asked: number, found: OptionPictures | null): KeptPictures | null {
  const before = kept?.asked === asked ? kept : null;
  if (found === null || before === null) return found === null ? before : { asked, sources: found.sources };
  return { asked, sources: before.sources.map((source, index) => found.sources[index] ?? source) };
}
