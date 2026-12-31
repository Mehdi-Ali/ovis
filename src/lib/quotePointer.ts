/** The words right before and right after a selection, as the reply draws them. */
export interface WordsAround { before: string; after: string }

const WHOLE_WORDS = 12;
const END_WORDS = 4;
const MOST_AROUND = 16;

/**
 * Text as letters and digits alone, so a reply's markdown and the words the page draws from it compare
 * equal: link targets, list numbers, task boxes and a code fence's language are not drawn as words.
 */
export function quoteKey(text: string): string {
  return text
    .replace(/^[ \t]*(?:```|~~~)[^\n]*$/gm, "")
    .replace(/\]\([^)\n]*\)/g, "]")
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "")
    .toLowerCase();
}

/** How often `key` stands in `texts`, counted to two: once or more than once is all that matters. */
function standing(key: string, texts: readonly string[]): number {
  let count = 0;
  for (const text of texts) for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) if (++count > 1) return count;
  return count;
}

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== "");
const once = (text: string, texts: readonly string[]): boolean => standing(quoteKey(text), texts) === 1;

/** The fewest words from one end of `words` that stand once in `texts`; past half of them, the fewest there are. */
function end(words: readonly string[], take: (count: number) => string[], texts: readonly string[]): { text: string; alone: boolean } {
  for (let count = END_WORDS; count <= words.length / 2; count++) {
    const text = take(count).join(" ");
    if (once(text, texts)) return { text, alone: true };
  }
  return { text: take(END_WORDS).join(" "), alone: false };
}

/**
 * The words that stand for `quote` in a message to the agent that wrote it: the first and last words of
 * a long selection, and the words around it (the selection marked with `[[ ]]`) when it stands more
 * than once in `replies`, the `quoteKey` of each reply in the chat. Null: the quote goes as it is, being
 * short and the only one, or not found in the replies as it was drawn.
 */
export function quotePointer(quote: string, around: WordsAround, replies: readonly string[]): string | null {
  const key = quoteKey(quote);
  if (key === "" || standing(key, replies) === 0) return null;
  const words = wordsOf(quote);
  let short = words.join(" ");
  let alone = once(quote, replies);
  if (words.length > WHOLE_WORDS) {
    const head = end(words, (count) => words.slice(0, count), replies);
    const tail = end(words, (count) => words.slice(-count), [key]);
    if (!tail.alone) return null;
    short = `${head.text} … ${tail.text}`;
    // a paragraph that stands once can still open like another one all the way to its middle
    alone = head.alone;
    if (alone) return short.length < quote.length ? short : null;
  }
  if (alone) return null;
  const before = wordsOf(around.before), after = wordsOf(around.after);
  const open = /\s$/.test(around.before) ? " " : "", close = /^\s/.test(around.after) ? " " : "";
  let marked = short;
  for (let count = END_WORDS; count <= MOST_AROUND; count++) {
    const lead = before.slice(-count).join(" ") + open, rest = close + after.slice(0, count).join(" ");
    marked = `${lead}[[${short}]]${rest}`.trim();
    if (standing(quoteKey(`${lead}${quote}${rest}`), replies) <= 1) break;
  }
  return marked;
}
