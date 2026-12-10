import "./ConductorDashboard.css";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, Gauge, CircleHelp, LayoutList, ListChecks } from "lucide-react";
import type { ConductorDashboardResponse } from "../../shared/conductor-dashboard.ts";
import { agoLabel, questionBuckets, resourceAlert, useConductorDashboard } from "../lib/conductorDashboard.ts";
import { useT } from "../lib/i18n.ts";
import { usePhoneSheetBack } from "../lib/sheetHistory.ts";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { ConductorQuestions } from "./ConductorQuestions.tsx";
import { ConductorResources } from "./ConductorResources.tsx";
import { ConductorSessionDetail } from "./ConductorSessionDetail.tsx";
import { ConductorSessions } from "./ConductorSessions.tsx";

// Fork code, local patch: Conductor dashboard. Read-only: it never writes anywhere.
export type ConductorTab = "sessions" | "questions" | "resources";
export { LayoutList as ConductorIcon };

export interface ConductorDashboardProps {
  data: ConductorDashboardResponse | null;
  error: string | null;
  loadedAt: number | null;
  now: number;
  wide: boolean;
  onRefresh(): void;
  onLeave(): void;
  onOpen(paneId: string): void;
  /** where the page starts: a tab and a session's detail (a test's way in) */
  start?: { tab?: ConductorTab; selected?: string };
}

export function ConductorDashboard({ data, error, loadedAt, now, wide, onRefresh, onLeave, onOpen, start }: ConductorDashboardProps) {
  const t = useT();
  const [tab, setTab] = useState<ConductorTab>(start?.tab ?? "sessions");
  const [selected, setSelected] = useState<string | null>(start?.selected ?? null);
  usePhoneSheetBack(() => setSelected(null), selected !== null && !wide);
  const configured = data !== null && data.configured ? data : null;
  const session = configured?.dashboard?.sessions.find((one) => one.title === selected) ?? null;
  const waiting = configured === null ? 0 : questionBuckets(configured).waitingNow.length;
  const alert = configured !== null && resourceAlert(configured);
  const ago = loadedAt === null ? null : agoLabel(now - loadedAt);
  const chip = ago === null ? t("loading…") : ago.unit === "s" ? t("updated {n}s ago", { n: ago.n }) : ago.unit === "min" ? t("updated {n} min ago", { n: ago.n }) : t("updated {n}h ago", { n: ago.n });
  const tabs: { id: ConductorTab; label: string; Icon: typeof ListChecks; badge: string | null }[] = [
    { id: "sessions", label: t("Sessions"), Icon: ListChecks, badge: null },
    { id: "questions", label: t("Questions|Conductor tab"), Icon: CircleHelp, badge: waiting > 0 ? String(waiting) : null },
    { id: "resources", label: t("Resources"), Icon: Gauge, badge: alert ? "!" : null },
  ];
  const detail = configured !== null && session !== null
    ? <ConductorSessionDetail session={session} response={configured} onOpen={onOpen} {...(wide ? {} : { onClose: () => setSelected(null) })} />
    : null;
  const panels: Record<ConductorTab, ReactNode> = configured === null ? { sessions: null, questions: null, resources: null } : {
    sessions: <ConductorSessions response={configured} selected={selected} onSelect={setSelected} />,
    questions: <ConductorQuestions response={configured} />,
    resources: <ConductorResources response={configured} now={now} />,
  };
  const pushed = !wide && detail !== null;
  return (
    <div className={`conductor${wide ? " is-wide" : ""}`}>
      <header className="conductor-top">
        <button type="button" className="icon-button" aria-label={t("Back to Ovis")} title={t("Back to Ovis")} onClick={onLeave}><ChevronLeft aria-hidden="true" /></button>
        <h1 className="conductor-heading">Conductor</h1>
        <button type="button" className="conductor-chip" title={t("Tap to refresh")} onClick={onRefresh}>{chip}</button>
      </header>
      {data === null ? <p className="conductor-muted" role="status">{error !== null ? error : t("Loading the dashboard…")}</p>
        : !data.configured ? <p className="conductor-muted" role="status">{t("Conductor dashboard is not configured on this PC")}</p>
        : (
          <>
            {error !== null && <p className="conductor-muted" role="status">{t("Could not refresh: {error}", { error })}</p>}
            {data.dashboard === null && <div className="error-state" role="alert"><p className="error-message">{data.error ?? t("The collector gave no document")}</p></div>}
            {pushed ? <div className="conductor-pushed">{detail}</div> : wide ? (
              <div className="conductor-columns">
                <div className="conductor-column">{panels.sessions}</div>
                <div className="conductor-column">{panels.questions}</div>
                <div className="conductor-column">{panels.resources}</div>
                <div className="conductor-column is-detail">{detail ?? <p className="conductor-muted">{t("Pick a session to see its detail")}</p>}</div>
              </div>
            ) : <div className="conductor-body">{panels[tab]}</div>}
            {!wide && !pushed && (
              <nav className="conductor-tabs" aria-label={t("Conductor sections")}>
                {tabs.map(({ id, label, Icon, badge }) => (
                  <button key={id} type="button" className="conductor-tab" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                    {badge !== null && <span className="conductor-badge">{badge}</span>}
                  </button>
                ))}
              </nav>
            )}
          </>
        )}
    </div>
  );
}

/** The page App.tsx shows while the mode is on: the poll, the clock and the width, around the component above. */
export function ConductorDashboardPage({ onLeave, onOpen }: { onLeave(): void; onOpen(paneId: string): void }) {
  const { data, error, loadedAt, refresh } = useConductorDashboard(true);
  const wide = useMediaQuery("(min-width: 769px)");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(tick);
  }, []);
  return <ConductorDashboard data={data} error={error} loadedAt={loadedAt} now={now} wide={wide} onRefresh={refresh} onLeave={onLeave} onOpen={onOpen} />;
}

export function ConductorFootEntry({ onOpen }: { onOpen(): void }) {
  const t = useT();
  return (
    <button type="button" className="btn btn-ghost sidebar-footer-action sidebar-footer-pc conductor-foot-entry" onClick={onOpen}>
      <LayoutList aria-hidden="true" />
      <span className="sidebar-footer-pc-name">{t("Open Conductor dashboard")}</span>
    </button>
  );
}
