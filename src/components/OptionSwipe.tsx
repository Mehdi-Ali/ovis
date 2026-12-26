import { useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { ChevronLeft, ChevronRight, ImageOff, Maximize2 } from "lucide-react";

import "./OptionSwipe.css";

import { useT } from "../lib/i18n.ts";
import { arrowStep, nearestSlide } from "../lib/optionSwipe.ts";
import { MarkdownImage, MarkdownImageContext } from "./Markdown.tsx";

/** no scroll event for this long: the track rests on a slide */
const SETTLE_MS = 150;
/** a second press this soon belongs to the one that brought the option in */
const DOUBLE_MS = 500;
const ANSWER = "button.prompt-card-option, .prompt-card-option input";
const PICTURE = ".markdown-image-open";

export interface OptionSlide {
  /** the option's index in the prompt */
  index: number;
  label: string;
  /** the image's address as the agent wrote it */
  source: string | null;
  /** the option's own row, and what belongs under it */
  option: ReactNode;
}

export interface OptionSwipeHandle {
  /** Left and Right step through the options, wherever the focus is in the card. */
  onKeyDown(event: KeyboardEvent): void;
}

function OptionPicture({ source, label }: { source: string; label: string }) {
  const t = useT();
  const resolve = useContext(MarkdownImageContext);
  const missing = <span className="option-slide-missing"><ImageOff aria-hidden="true" />{t("Image unavailable")}</span>;
  return (
    <div className="option-slide-picture">
      {resolve === null ? missing : <MarkdownImage src={source} alt={label} fallback={missing} resolve={resolve} interactive standalone />}
      <span className="option-slide-zoom" aria-hidden="true"><Maximize2 /></span>
    </div>
  );
}

/**
 * A question's options one at a time, each under its picture. The picture opens the chat's image
 * viewer and the row under it answers: two buttons, never one in the other. An option that is not
 * the one in view is brought into view by a press, never answered by it.
 */
export function OptionSwipe({ slides, first, focused, className, role, label, busy, ref }: {
  slides: OptionSlide[];
  /** the option to open on: the one the menu stands on */
  first: number | null;
  /** the option that had the focus as a plain row, before its pictures came: it opens there and keeps it */
  focused: number | null;
  className: string; role?: "group"; label?: string; busy: boolean;
  ref?: Ref<OptionSwipeHandle>;
}) {
  const t = useT();
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(() => Math.max(0, slides.findIndex((slide) => slide.index === (focused ?? first))));
  const now = useRef(current);
  // where a press or a key sent the track: the slides it passes on the way are not picked up
  const heading = useRef(false);
  const broughtIn = useRef(-Infinity);
  const settle = useRef<number | undefined>(undefined);

  const show = (at: number): void => { now.current = at; setCurrent(at); };
  const place = (at: number, smooth: boolean): void => {
    const node = track.current;
    const slide = node?.children[at] as HTMLElement | undefined;
    if (!node || !slide) return;
    const quiet = !smooth || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    node.scrollTo?.({ left: slide.offsetLeft - (node.clientWidth - slide.offsetWidth) / 2, behavior: quiet ? "auto" : "smooth" });
  };
  /** The focus goes along, or Enter would press an option out of view. */
  const bringFocus = (): void => {
    const node = track.current;
    const active = document.activeElement;
    const slide = node?.children[now.current];
    if (!node || !slide || active === null || !node.contains(active) || slide.contains(active)) return;
    const next = (active.matches(PICTURE) ? slide.querySelector<HTMLElement>(PICTURE) : null) ?? slide.querySelector<HTMLElement>(ANSWER);
    next?.focus({ preventScroll: true });
  };
  const settled = (): void => {
    settle.current = undefined;
    heading.current = false;
    read();
    bringFocus();
  };
  const waitSettled = (): void => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(settled, SETTLE_MS);
  };
  const read = (): void => {
    const node = track.current;
    // folded: nothing is laid out, and the slide in view stays the one it was
    if (!node || node.clientWidth === 0) return;
    const at = nearestSlide([...node.children].map((child) => ({ start: (child as HTMLElement).offsetLeft, size: (child as HTMLElement).offsetWidth })), node.scrollLeft, node.clientWidth);
    if (at !== now.current) show(at);
  };
  const go = (at: number): void => {
    if (at < 0 || at >= slides.length) return;
    heading.current = true;
    show(at);
    place(at, true);
    bringFocus();
    waitSettled();
  };

  useLayoutEffect(() => {
    if (now.current > 0) place(now.current, false);
    // the plain row left the page with the focus: anywhere else it is now, the user put it there
    if (focused !== null && (document.activeElement === null || document.activeElement === document.body)) track.current?.children[now.current]?.querySelector<HTMLElement>(ANSWER)?.focus({ preventScroll: true });
  }, []);
  // a turned phone, or the card unfolded again: the same option stays in view
  useEffect(() => {
    const node = track.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let width = node.clientWidth;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      if (width > 0) place(now.current, false);
    });
    observer.observe(node);
    return () => { observer.disconnect(); window.clearTimeout(settle.current); };
  }, []);

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      const by = arrowStep(event);
      if (by === 0 || slides.length < 2) return;
      event.preventDefault();
      go(now.current + by);
    },
  }));

  const byHand = (): void => { heading.current = false; };
  return (
    <div className={`${className} option-swipe`} role={role} aria-label={label} aria-busy={busy}>
      <div className="option-swipe-track" ref={track} onPointerDown={byHand} onWheel={byHand} onScroll={() => { if (!heading.current) read(); waitSettled(); }}>
        {slides.map((slide, at) => (
          <div key={slide.index} className={`option-slide${at === current ? " is-current" : ""}`} role="group" aria-label={t("Option {n} of {count}", { n: at + 1, count: slides.length })}
            onClickCapture={(event) => {
              const inView = at === now.current;
              const soon = performance.now() - broughtIn.current <= DOUBLE_MS;
              // a key's click has no detail: it is never the second half of a double click
              if (inView && (event.detail === 0 || !soon)) return;
              event.preventDefault();
              event.stopPropagation();
              // the track may have moved the option after it under the pointer by the second half
              if (inView || (soon && event.detail > 1)) return;
              broughtIn.current = performance.now();
              go(at);
            }}>
            {slide.source !== null && <OptionPicture source={slide.source} label={slide.label} />}
            {slide.option}
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="option-swipe-nav">
          <button type="button" className="icon-button option-swipe-step" aria-label={t("Previous option")} title={t("Previous option")} aria-disabled={current === 0} onClick={() => go(current - 1)}><ChevronLeft aria-hidden="true" /></button>
          <span className="option-swipe-dots" aria-hidden="true">{slides.map((slide, at) => <i key={slide.index} className={at === current ? "is-current" : undefined} />)}</span>
          <span className="option-swipe-count">{t("Option {n} of {count}", { n: current + 1, count: slides.length })}</span>
          <button type="button" className="icon-button option-swipe-step" aria-label={t("Next option")} title={t("Next option")} aria-disabled={current === slides.length - 1} onClick={() => go(current + 1)}><ChevronRight aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}
