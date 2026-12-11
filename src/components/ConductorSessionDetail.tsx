import "./ConductorSessionDetail.css";
import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import type { ConductorDashboardResponse, ConductorSession, MergedQuestion } from "../../shared/conductor-dashboard.ts";
import { kTokens, latestDecisions, sessionTone } from "../lib/conductorDashboard.ts";
import { useT, type Translate } from "../lib/i18n.ts";
import { cacheWord, Ring, ToneMark, toneWord } from "./ConductorSessions.tsx";

type Configured = Extract<ConductorDashboardResponse, { configured: true }>;

/** the pane to open: the one the roster knows by session id, else the one herdr says it holds */
export function openPane(session: ConductorSession, panes: Configured["panes"]): string | null {
  const known = session.live === null ? undefined : panes[session.live.sessionId]?.pane_id;
  return known ?? session.herdr?.paneId ?? null;
}

export function questionWord(t: Translate, question: MergedQuestion): string {
  switch (question.status) {
    case "open": return t("not sent yet");
    case "sent": return t("sent, no answer yet");
    case "asked": return t("asked, waits on you");
    case "picked": return t("picked, not relayed");
    default: return t("answered");
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="conductor-detail-section"><h3 className="conductor-detail-h">{title}</h3>{children}</section>;
}

export function ConductorSessionDetail({ session, response, onOpen, onClose }: { session: ConductorSession; response: Configured; onOpen(paneId: string): void; onClose?: () => void }) {
  const t = useT();
  const tone = sessionTone(session, response.panes);
  const { live, state, progress } = session;
  const pane = openPane(session, response.panes);
  const pct = live !== null && live.ctx !== null && live.line !== null && live.line > 0 ? Math.min(100, Math.round((live.ctx / live.line) * 100)) : null;
  const decisions = state === null ? [] : latestDecisions(session.title, state.decisions);
  return (
    <article className="conductor-detail" aria-label={session.title}>
      <header className="conductor-detail-top">
        {onClose !== undefined && <button type="button" className="icon-button" aria-label={t("Back to the session list")} onClick={onClose}><ChevronLeft aria-hidden="true" /></button>}
        <h2 className="conductor-detail-title conductor-wrap">{session.title}</h2>
        <ToneMark tone={tone} label={toneWord(t, session, tone)} />
      </header>
      {live === null ? <p className="conductor-muted">{t("not running")}</p> : (
        <div className="conductor-detail-facts">
          <span>{live.model ?? "–"}</span>
          <span>{kTokens(live.ctx)} / {kTokens(live.line ?? state?.session.relayLine)}</span>
          <span>{cacheWord(t, live.cacheLeftMin)}</span>
          <span>{session.head ?? "–"}</span>
          {pct !== null && <span className="conductor-bar" role="meter" aria-label={t("Context against the relay line")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct}%`}><span className="conductor-bar-fill" style={{ width: `${pct}%` }} /></span>}
        </div>
      )}
      {session.parked !== null && <p className="conductor-muted conductor-wrap">{session.parked}</p>}
      {session.stateNote !== null && <p className="conductor-muted">{session.stateNote}</p>}
      {session.stateErrors.map((line) => <p key={line} className="conductor-muted conductor-wrap">{line}</p>)}
      {session.warnings.length > 0 && <p className="conductor-muted">{session.warnings.join(", ")}</p>}
      {state !== null && progress !== null && (
        <Section title={t("Now")}>
          <div className="conductor-now"><Ring pct={progress.stepPct} /><div className="conductor-now-text">
            <span className="conductor-wrap">{progress.milestoneTitle} <small className="conductor-plan">{progress.milestoneId}</small></span>
            {progress.step !== null && progress.steps !== null && <span className="conductor-sub">{t("step {n} of {total}", { n: progress.step, total: progress.steps })}</span>}
            {state.current?.inFlight !== undefined && <span className="conductor-sub conductor-wrap">{state.current.inFlight}</span>}
            <span className="conductor-sub">{t("plan {done} of {total}", { done: progress.planDone, total: progress.planTotal })}</span>
          </div></div>
        </Section>
      )}
      {state !== null && (
        <>
          <Section title={t("Before and after")}>
            <p className="conductor-sub conductor-wrap">{state.previous === "" ? "–" : state.previous}</p>
            {state.next.length === 0 ? <p className="conductor-sub">–</p> : <ul className="conductor-plain">{state.next.map((line) => <li key={line} className="conductor-wrap">{line}</li>)}</ul>}
          </Section>
          <Section title={t("Blocked and depends")}>
            {state.blockers.length === 0 && state.depends.length === 0 && <p className="conductor-sub">–</p>}
            <ul className="conductor-plain">
              {state.blockers.map((blocker) => <li key={`${blocker.what}/${blocker.on}`} className="conductor-wrap conductor-blocked">{t("{what} (on {on})", { what: blocker.what, on: blocker.on })}</li>)}
              {state.depends.map((depend) => <li key={`${depend.on}/${depend.what}`} className="conductor-wrap">{depend.direction === "we-wait" ? t("waits for {on}: {what}", { on: depend.on, what: depend.what }) : t("{on} waits for it: {what}", { on: depend.on, what: depend.what })}</li>)}
            </ul>
          </Section>
          <Section title={t("Decisions")}>
            {decisions.length === 0 ? <p className="conductor-sub">–</p> : <ul className="conductor-plain">{decisions.map((decision) => <li key={decision.id} className="conductor-wrap">{decision.text}</li>)}</ul>}
          </Section>
        </>
      )}
      {session.questions.length > 0 && (
        <Section title={t("Questions of this session")}>
          <ul className="conductor-plain">
            {session.questions.map((question) => (
              <li key={question.id} className="conductor-wrap">
                {question.unknown || question.text === null ? <>{t("unknown question")} <code>{question.id}</code></> : question.text}
                <span className="conductor-sub"> · {questionWord(t, question)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <div className="conductor-detail-open">
        <button type="button" className="btn btn-primary" disabled={pane === null} aria-describedby={pane === null ? "conductor-open-reason" : undefined} onClick={() => { if (pane !== null) onOpen(pane); }}>{t("Open in Ovis")}</button>
        {pane === null && <p id="conductor-open-reason" className="conductor-muted">{t("This session has no pane to open")}</p>}
      </div>
    </article>
  );
}
