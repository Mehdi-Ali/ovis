import { describe, expect, it } from "bun:test";
import { quoteKey, quotePointer } from "./quotePointer.ts";

const NONE = { before: "", after: "" };
const TEST = "**Start now on the iPhone:** install 60000179 from [TestFlight](https://example.com/tf), then open Home, Practice. Reply \"rush\" if it's fun, or tell me what's wrong.";
const MAPS = "Next test: new maps. Reply \"maps\" if they're fine, or tell me what's wrong.\n\n1. Try the market, the one with the red tents.\n2. Try the palace, the one with the blue tiles.";
const chat = [TEST, MAPS].map(quoteKey);

describe("a quote as a pointer into the reply", () => {
  it("names a long selection by its first and last words", () => {
    expect(quotePointer("Start now on the iPhone: install 60000179 from TestFlight, then open Home, Practice. Reply \"rush\" if it's fun, or tell me what's wrong.", NONE, chat))
      .toBe("Start now on the … tell me what's wrong.");
  });

  it("joins a selection over several lines into one line, list numbers of the reply left out", () => {
    expect(quotePointer("Try the market, the one with the red tents.\nTry the palace, the one with the blue tiles.", NONE, chat))
      .toBe("Try the market, the … with the blue tiles.");
  });

  it("sends a short selection as it is while its words stand once", () => {
    expect(quotePointer("new maps", { before: "Next test: ", after: ". Reply" }, chat)).toBeNull();
  });

  it("adds the words around a selection whose words stand more than once, and marks it", () => {
    expect(quotePointer("tell me what's wrong.", { before: "Next test: new maps. Reply \"maps\" if they're fine, or ", after: "" }, chat))
      .toBe("if they're fine, or [[tell me what's wrong.]]");
  });

  it("keeps a selection that starts or ends inside a word joined to its word", () => {
    expect(quotePointer("ell me wh", { before: "if they're fine, or t", after: "at's wrong." }, chat)).toBe("they're fine, or t[[ell me wh]]at's wrong.");
  });

  it("takes more words around it until the place is the only one", () => {
    const twice = ["red a b c d stop here", "blue a b c d stop here"].map(quoteKey);
    expect(quotePointer("stop here", { before: "blue a b c d ", after: "" }, twice)).toBe("blue a b c d [[stop here]]");
  });

  it("takes more first and last words while they stand elsewhere", () => {
    const one = "We will test the maps on the phone tonight and then the bots, the sound and the menus as well.";
    const other = "We will test the bots tomorrow.";
    expect(quotePointer(one, NONE, [one, other].map(quoteKey))).toBe("We will test the maps … the menus as well.");
    const end = "Alpha one two three, then stop the clock now, and later once more after lunch stop the clock now";
    expect(quotePointer(end, NONE, [quoteKey(end)])).toBe("Alpha one two three, … lunch stop the clock now");
  });

  it("marks a long paragraph that stands twice by the words before it", () => {
    const same = "The build is ready and all of its checks passed, so you can install it on the phone now.";
    expect(quotePointer(same, { before: "Second try. ", after: "" }, [`First try. ${same}`, `Second try. ${same}`].map(quoteKey)))
      .toBe("Second try. [[The build is ready … on the phone now.]]");
  });

  it("sends the whole of a long selection when what is left of it would stand for another one too", () => {
    const one = (word: string) => `Install the new build on the phone, open Home, go to Practice, pick a map and check the ${word} lights, then reply good or tell me what is wrong with it.`;
    const twice = ["MARKET", "PALACE"].map((word) => quoteKey(`Here is what to do now: ${one(word)} Thanks.`));
    expect(quotePointer(one("MARKET"), { before: "Here is what to do now: ", after: " Thanks." }, twice)).toBeNull();
  });

  it("goes past the selection's own paragraph only when that does not tell the places apart", () => {
    const texts = ["Phone: Reply yes. Maps", "Desk: Reply yes. Bots", "Say yes now. Maps"].map(quoteKey);
    const near = { before: "Reply ", after: "." };
    expect(quotePointer("yes", { before: "Say ", after: " now.", wider: { before: "Say ", after: " now. Maps" } }, texts)).toBe("Say [[yes]] now.");
    expect(quotePointer("yes", { ...near, wider: { before: "Desk: Reply ", after: ". Bots" } }, texts)).toBe("Desk: Reply [[yes]]. Bots");
    expect(quotePointer("yes", near, texts)).toBe("Reply [[yes]].");
  });

  it("keeps the four words around it when no number of them tells the places apart", () => {
    const same = quoteKey("a b c d e f yes g h i j k l");
    expect(quotePointer("yes", { before: "a b c d e f ", after: " g h i j k l" }, [same, same])).toBe("c d e f [[yes]] g h i j");
  });

  it("gives no pointer for words it cannot find in the replies, or when nothing gets shorter", () => {
    expect(quotePointer("These words were drawn by the page and are not in any reply that the chat has read so far", NONE, chat)).toBeNull();
    const letters = "a b c d e f g h i j k l m";
    expect(quotePointer(letters, NONE, [quoteKey(letters)])).toBe("a b c d … j k l m");
    expect(quotePointer("…", NONE, chat)).toBeNull();
  });
});
