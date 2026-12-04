import type { SidebarAgent } from "../../shared/agent-roster.ts";
import type { AgentGroup } from "./agentRoster.ts";
import type { Translate } from "./i18n.ts";
import { nonblank } from "../../shared/agent-roster.ts";
import { customTabLabel } from "./tabName.ts";

export function inboxStateWord(group: AgentGroup, t: Translate): string {
  switch (group) {
    case "blocked": return t("Needs you");
    case "working": return t("Working");
    case "done": return t("Done");
    case "idle": return t("Ready");
  }
}

export function inboxAsks(group: AgentGroup): boolean {
  return group === "blocked" || group === "done";
}

/** The session a row stands for: its tab's name, else the pane's title, else its workspace's label (a pane with no tab info has no tab). */
export function inboxSessionName({ tab, pane, workspace }: SidebarAgent): string {
  return (tab ? customTabLabel(tab) : null) ?? nonblank(pane.label) ?? nonblank(pane.title) ?? nonblank(workspace.label) ?? "";
}

/** `<PC> · <session>`: the PC always shows, a lone one too. */
export function inboxPlaceLine(machine: string, session: string): string {
  return session === "" ? machine : `${machine} · ${session}`;
}

export function inboxRowLine(input: { online: boolean; group: AgentGroup; words: string | null; failed?: boolean }, t: Translate): string {
  if (!input.online) return t("Offline");
  return input.words ?? (input.failed ? t("Turn failed") : inboxStateWord(input.group, t));
}
