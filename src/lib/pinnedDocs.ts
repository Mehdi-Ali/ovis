import { useCallback, useEffect, useSyncExternalStore } from "react";

import { samePinPath, type PinnedDoc } from "../../shared/pinned-docs.ts";
import { ApiError, fetchPinnedDocs, pinDoc, unpinDoc } from "./api.ts";
import { usePageVisible } from "./visibility.ts";

// Fork code, local patch: docs pinned to an agent's chat (shared/pinned-docs.ts).
export const PINNED_DOCS_POLL_MS = 15_000;
const ASK_TIMEOUT_MS = 10_000;

const NONE: readonly PinnedDoc[] = [];
/** what this page last heard of each pane's pins: the chat's row and the file viewer's pin button read the same list */
const held = new Map<string, readonly PinnedDoc[]>();
const listeners = new Set<() => void>();
/** set once the server said it has no such route, or that this device only watches: nothing is asked again */
let silent = false;

export const pinnedDocsOf = (pane: string): readonly PinnedDoc[] => held.get(pane) ?? NONE;

export function subscribePinnedDocs(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A pane's pins as the server just listed them. The list held stays, and no listener is told, when they are the same. */
export function receivePinnedDocs(pane: string, pins: readonly PinnedDoc[]): void {
  const before = pinnedDocsOf(pane);
  if (before.length === pins.length && before.every((pin, index) => pin.path === pins[index]!.path && pin.title === pins[index]!.title)) return;
  if (pins.length === 0) held.delete(pane); else held.set(pane, pins);
  for (const listener of [...listeners]) listener();
}

/** Tests only. */
export function resetPinnedDocs(): void {
  held.clear();
  listeners.clear();
  silent = false;
}

export const isPinned = (pins: readonly PinnedDoc[], path: string): boolean => pins.some((pin) => samePinPath(pin.path, path));

/** A server from before the feature (404) and a watching device (403) are asked once, not every 15 seconds. */
export const stopsAsking = (error: unknown): boolean => error instanceof ApiError && (error.status === 404 || error.status === 403);

export interface PinnedDocsState {
  pins: readonly PinnedDoc[];
  /** rejects with the server's reason */
  pin(path: string, title?: string): Promise<void>;
  unpin(path: string): Promise<void>;
}

/**
 * The docs pinned to `paneId`'s chat, asked when the chat opens, when the page shows again, when
 * `refreshKey` changes (the agent's status: an agent that pins is working) and every 15 seconds
 * while the page is visible. Null asks nothing: no pane, a pane of another PC, a watching device.
 * Without `poll` it asks once and then follows what the page hears: the file viewer's pin button
 * beside a chat whose row already polls.
 */
export function usePinnedDocs(paneId: string | null, refreshKey: unknown = null, poll = true): PinnedDocsState {
  const pins = useSyncExternalStore(subscribePinnedDocs, () => paneId === null ? NONE : pinnedDocsOf(paneId), () => NONE);
  const visible = usePageVisible();
  useEffect(() => {
    if (paneId === null || !visible || silent) return;
    const abort = new AbortController();
    let timer: number | undefined;
    const load = async (): Promise<void> => {
      try {
        const { pins: listed } = await fetchPinnedDocs(paneId, AbortSignal.any([abort.signal, AbortSignal.timeout(ASK_TIMEOUT_MS)]));
        if (abort.signal.aborted) return;
        receivePinnedDocs(paneId, listed);
      } catch (error) {
        if (abort.signal.aborted) return;
        if (stopsAsking(error)) { silent = true; return; }
      }
      if (poll) timer = window.setTimeout(() => void load(), PINNED_DOCS_POLL_MS);
    };
    void load();
    return () => { abort.abort(); window.clearTimeout(timer); };
  }, [paneId, visible, refreshKey, poll]);
  const pin = useCallback(async (path: string, title?: string): Promise<void> => {
    if (paneId !== null) receivePinnedDocs(paneId, (await pinDoc(paneId, path, title)).pins);
  }, [paneId]);
  const unpin = useCallback(async (path: string): Promise<void> => {
    if (paneId !== null) receivePinnedDocs(paneId, (await unpinDoc(paneId, path)).pins);
  }, [paneId]);
  return { pins, pin, unpin };
}
