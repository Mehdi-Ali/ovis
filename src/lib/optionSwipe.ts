/** Which slide is in view, and what a key does: the option swipe's arithmetic (components/OptionSwipe.tsx). */

/** The slide whose middle is nearest the middle of what the track shows. */
export function nearestSlide(slides: readonly { start: number; size: number }[], scrolled: number, width: number): number {
  const middle = scrolled + width / 2;
  let best = 0;
  let distance = Infinity;
  slides.forEach(({ start, size }, index) => {
    const away = Math.abs(start + size / 2 - middle);
    if (away < distance) { best = index; distance = away; }
  });
  return best;
}

/** A field whose caret Left and Right move, or a box they scroll. */
const KEEPS_ARROWS = "input:not([type='checkbox']), textarea, select, pre, [contenteditable='true']";

export function arrowStep(event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; target: EventTarget | null }): -1 | 0 | 1 {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  const by = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
  return by === 0 || (event.target as Element | null)?.closest?.(KEEPS_ARROWS) ? 0 : by;
}
