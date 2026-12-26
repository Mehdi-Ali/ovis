/**
 * The picture an agent drew for each option of its question. The question tools have no picture
 * field, so an agent shows them as markdown images in its words before the question, each with the
 * option's label as its alt text: `![Ring on the ground](pictures/ring.png)`.
 */
import type { ConversationTurn, InteractivePrompt } from "../../shared/protocol.ts";

import { askedQuestions } from "../../shared/askQuestions.ts";

const IMAGE_RE = /!\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\s]|\([^()\s]*\))+))(?:\s+"[^"\n]*")?\s*\)/g;
const CODE_RE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))|`[^`\n]*`/gm;
/** the pane's edge can cut an address anywhere, its ending too */
const CUT = "(?:\\s*\\n\\s*)?";
const ENDINGS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].map((ending) => [...ending].join(CUT)).join("|");
/** how Claude Code's terminal draws a markdown image: `Ring on the ground (pictures/ring.png)` */
const DRAWN_RE = new RegExp(`\\(((?:[^()]|\\([^()\\s]*\\))+?\\.${CUT}(?:${ENDINGS}))${CUT}\\)`, "gi");
/** a path that says where it starts: only such a one may hold a space, a remark in brackets holds them too */
const PLACED_RE = /^(?:[A-Za-z]:[\\/]|file:|[/~\\]|\.{1,2}[\\/])/;
const MARKER_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;
/** the most line breaks looked for inside an image's name */
const WRAPPED_LINES = 4;
/** the most words of a description tried as the end of a label the terminal wrapped */
const WRAPPED_WORDS = 8;

/** a script that wraps anywhere, where a line break stands for no space */
const UNSPACED = "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}]";
const UNSPACED_GAP_RE = new RegExp(`(?<=${UNSPACED}) | (?=${UNSPACED})`, "gu");
/** what may stand between an image and the name of the next one on its line */
const BETWEEN_RE = /^[\s,;|·、，]+/;
const LEAD_IN_RE = /:\s+|：\s*/g;
/** what ends the words before a name that starts on its own line: anything else may be the name's own start, wrapped */
const ENDED_RE = /(?:^|\n[ \t]*\n|[):.!?;,…。！？：；，、])\s*$/;

/** a remark's first word, ahead of the file it names */
const REMARK_RE = /^\s*[a-z.:]{1,8}\s*\n[^\\/]*$/i;

const plain = (text: string): string => text.replace(/\(recommended\)/gi, " ").replace(/[*_`]/g, "").replace(/\s+/g, " ").replace(UNSPACED_GAP_RE, "").trim().toLowerCase();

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
function optionNamed(names: readonly string[][], name: string): number {
  if (name === "") return -1;
  const exact = names.findIndex((all) => all[0] === name);
  return exact >= 0 ? exact : names.findIndex((all) => all.includes(name));
}

/**
 * The option an image drawn at `end` is for, and where its name starts, looking back no further than
 * `from`. The name is all that stands on the image's own line, after a list mark or a lead-in with a
 * colon, or on the lines a narrow pane wrapped it over: words that only end in a label, `Red vs blue
 * (all.png)`, name no option. The longest name wins, since the last line of a wrapped one can be
 * another option's label. `sure` is false when the line before may be a part of the name.
 */
function drawnName(names: readonly string[][], words: string, from: number, end: number): { index: number; start: number; sure: boolean } | null {
  let found: { index: number; start: number; sure: boolean } | null = null;
  // marks and spaces that a name is compared without make it longer as drawn, never by this much
  const furthest = end - Math.max(...names.flat().map((name) => name.length)) - 200;
  let longest = 0;
  let stop = end;
  for (let lines = 0; lines <= WRAPPED_LINES; lines += 1) {
    const line = Math.max(from, stop === 0 ? 0 : words.lastIndexOf("\n", stop - 1) + 1);
    const drawn = words.slice(line, stop);
    if (lines > 0 && drawn.trim() === "") break;
    const skipped = [0, MARKER_RE.exec(drawn)?.[0].length ?? 0];
    if (line === from) skipped.push(BETWEEN_RE.exec(drawn)?.[0].length ?? 0);
    const leads = [...drawn.matchAll(LEAD_IN_RE)].map((match) => match.index + match[0].length);
    for (const at of [...skipped, ...leads]) {
      if (line + at < furthest) continue;
      const name = plain(words.slice(line + at, end));
      const index = optionNamed(names, name);
      if (index < 0 || name.length <= longest) continue;
      // `1. Red: Red (r.png)`: a lead-in that is the label again goes with the name
      const lead = leads.includes(at) ? plain(drawn.slice(0, at).replace(MARKER_RE, "").replace(/[:：]\s*$/, "")) : "";
      const start = leads.includes(at) && optionNamed(names, lead) !== index ? line + at : line;
      found = { index, start, sure: start === from || at === skipped[1] && at > 0 || ENDED_RE.test(words.slice(from, start)) };
      longest = name.length;
    }
    if (line === from) break;
    stop = line - 1;
  }
  return found;
}

/** A drawn image's address, its wrapped lines joined; null for a remark that only names a file. */
function drawnPath(drawn: string): string | null {
  const path = drawn.replace(/\s*\n\s*/g, "");
  if (PLACED_RE.test(path)) return path;
  return /\s/.test(path) || REMARK_RE.test(drawn) ? null : path;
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
      const index = optionNamed(names, name);
      if (index >= 0) sources[index] = (bracketed ?? bare)!;
    }
  }
  // the reply that asks is not in Claude's session file until the answer: its pictures are on the screen only
  let words = prompt.screen_words ?? null;
  if (words !== null) {
    const drawn: { index: number; start: number; end: number; path: string; sure: boolean }[] = [];
    let from = 0;
    for (const match of words.matchAll(DRAWN_RE)) {
      const path = drawnPath(match[1]!);
      const named = path === null ? null : drawnName(names, words, from, match.index);
      if (path === null || named === null) continue;
      from = match.index + match[0].length;
      drawn.push({ ...named, end: from, path });
    }
    let kept = "";
    let offset = 0;
    for (const image of drawn) {
      // a name that may be the end of longer words gives way to a sure one
      if (!image.sure && drawn.some((other) => other.sure && other.index === image.index)) continue;
      sources[image.index] = image.path;
      kept += words.slice(offset, image.start);
      offset = image.end;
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
