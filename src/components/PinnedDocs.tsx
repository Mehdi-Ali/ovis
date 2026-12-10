import { useContext } from "react";
import { FileText, Pin, PinOff, X } from "lucide-react";

import "./PinnedDocs.css";
import type { PinnedDoc } from "../../shared/pinned-docs.ts";
import { LOCAL_MACHINE } from "../../shared/machines.ts";
import { OpenFileContext } from "../lib/filePaths.ts";
import { useT } from "../lib/i18n.ts";
import { useMachineId } from "../lib/machineContext.tsx";
import { isPinned, usePinnedDocs } from "../lib/pinnedDocs.ts";

// Fork code, local patch: docs pinned to an agent's chat (shared/pinned-docs.ts). The row follows
// Amazon Q Developer's pinned context area (pins of one chat, removable in place) and Slack's
// pinned bar (one thin bar under the header).

export interface PinnedDocsRowProps {
  pins: readonly PinnedDoc[];
  /** null: nothing here opens a file */
  onOpen: ((path: string) => void) | null;
  /** null: this chat's pins cannot be changed from here */
  onUnpin: ((path: string) => void) | null;
}

/** One line of chips above the transcript, one per pinned doc; it scrolls sideways when they do not fit. */
export function PinnedDocsRow({ pins, onOpen, onUnpin }: PinnedDocsRowProps) {
  const t = useT();
  if (pins.length === 0) return null;
  return <div className="pinned-docs" role="group" aria-label={t("Pinned docs")}>
    <Pin className="pinned-docs-mark" aria-hidden="true" />
    <ul className="pinned-docs-list">
      {pins.map((pin) => <li key={pin.path} className="pinned-doc">
        <button type="button" className="pinned-doc-open" title={pin.path} disabled={onOpen === null} onClick={() => onOpen?.(pin.path)}>
          <FileText aria-hidden="true" /><span className="pinned-doc-title">{pin.title}</span>
        </button>
        {onUnpin !== null && <button type="button" className="pinned-doc-unpin" aria-label={t("Unpin {title}", { title: pin.title })} title={t("Unpin {title}", { title: pin.title })} onClick={() => onUnpin(pin.path)}>
          <X aria-hidden="true" />
        </button>}
      </li>)}
    </ul>
  </div>;
}

/** The pane the pins of a chat are asked for: this PC's, for a device that can change them. */
function usePinPane(paneId: string | null, watching: boolean): string | null {
  const machineId = useMachineId();
  return machineId === LOCAL_MACHINE && !watching ? paneId : null;
}

/** A chat's pinned docs, above its transcript. `refreshKey` asks again when it changes (the agent's status). */
export function ChatPinnedDocs({ paneId, watching, refreshKey }: { paneId: string; watching: boolean; refreshKey?: unknown }) {
  const open = useContext(OpenFileContext);
  const { pins, unpin } = usePinnedDocs(usePinPane(paneId, watching), refreshKey);
  // a refused unpin leaves the chip where it is; the next poll says what the server holds
  return <PinnedDocsRow pins={pins} onOpen={open} onUnpin={(path) => { void unpin(path).catch(() => {}); }} />;
}

/**
 * The file viewer's pin control for the file it shows: pins it to the chat of the pane the file was
 * opened from, or unpins it. Nothing for a file opened from no pane, from another PC, or on a watching device.
 */
export function PinDocButton({ paneId, path, watching = false, menuItem = false, onDone }: { paneId: string | null; path: string; watching?: boolean; menuItem?: boolean; onDone?: () => void }) {
  const t = useT();
  const pane = usePinPane(paneId, watching);
  const { pins, pin, unpin } = usePinnedDocs(pane, null, false);
  if (pane === null) return null;
  const pinned = isPinned(pins, path);
  const label = pinned ? t("Unpin from this chat") : t("Pin to this chat");
  const toggle = (): void => {
    void (pinned ? unpin(path) : pin(path)).catch(() => {});
    onDone?.();
  };
  const Icon = pinned ? PinOff : Pin;
  return menuItem
    ? <button type="button" role="menuitem" className="file-viewer-more-item" onClick={toggle}><Icon aria-hidden="true" />{label}</button>
    : <button type="button" className="icon-button file-viewer-action file-viewer-wide" aria-pressed={pinned} aria-label={label} title={label} onClick={toggle}><Icon aria-hidden="true" /></button>;
}
