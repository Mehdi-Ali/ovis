import "./ConductorSessions.css";
import type { ConductorDashboardResponse, ConductorSession } from "../../shared/conductor-dashboard.ts";
import { kTokens, paneOf, sessionTone, sortSessions, type Tone } from "../lib/conductorDashboard.ts";
import { useT, type Translate } from "../lib/i18n.ts";

type Configured = Extract<ConductorDashboardResponse, { configured: true }>;

/** the written state, so no state is told by colour alone: a parked session says `parked`, its text lives on line 2 and the detail */
export function toneWord(t: Translate, session: ConductorSession, tone: Tone): string {
  if (tone === "waiting") return t("waits on you");
  if (session.parked !== null) return t("parked");
  return tone === "working" ? t("working") : t("idle");
}

export function ToneMark({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={`conductor-tone is-${tone}`}>
      <span className={`conductor-dot is-${tone}`} aria-hidden="true" />
      <span className="conductor-tone-label">{label}</span>
    </span>
  );
}

export function Ring({ pct }: { pct: number | null }) {
  return (
    <span className="conductor-ring">
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="15.5" pathLength={100} />
        {pct !== null && pct > 0 && <circle className="is-done" cx="18" cy="18" r="15.5" pathLength={100} strokeDasharray={`${Math.max(0, Math.min(100, pct))} 100`} />}
      </svg>
      <span className="conductor-ring-text">{pct === null ? "–" : `${Math.round(pct)}%`}</span>
    </span>
  );
}

/** the cache, in minutes: a dash-free sentence for a session with none known */
export function cacheWord(t: Translate, minutes: number | null): string {
  if (minutes === null) return t("cache unknown");
  return minutes <= 0 ? t("cache cold") : t("cache {n}m", { n: Math.round(minutes) });
}

/** line 3 of a row: the context, then the cache minutes while it is warm, `cache cold` in the danger colour once it is not */
function Usage({ live }: { live: NonNullable<ConductorSession["live"]> }) {
  const t = useT();
  const { cacheLeftMin } = live;
  return (
    <span className="conductor-sub conductor-line">
      <span>{kTokens(live.ctx)}</span>
      {cacheLeftMin !== null && <span>{" · "}{cacheLeftMin <= 0 ? <span className="conductor-cold">{t("cache cold")}</span> : `${Math.round(cacheLeftMin)}m`}</span>}
    </span>
  );
}

function Row({ session, response, selected, onSelect }: { session: ConductorSession; response: Configured; selected: boolean; onSelect(title: string): void }) {
  const t = useT();
  const tone = sessionTone(session, response.panes);
  const { progress, live } = session;
  const fraction = progress !== null && progress.step !== null && progress.steps !== null ? ` · ${progress.step}/${progress.steps}` : null;
  const second = progress !== null ? progress.milestoneTitle : session.parked;
  return (
    <li>
      <button type="button" className={`conductor-row${selected ? " is-selected" : ""}`} aria-current={selected ? "true" : undefined} onClick={() => onSelect(session.title)}>
        <Ring pct={progress?.stepPct ?? null} />
        <span className="conductor-row-main">
          <span className="conductor-row-head">
            <span className="conductor-title">{session.title}</span>
            <ToneMark tone={tone} label={toneWord(t, session, tone)} />
          </span>
          {second !== null && (
            <span className="conductor-sub conductor-line">
              <span className="conductor-ellipsis">{second}</span>
              {fraction !== null && <span className="conductor-tail">{fraction}</span>}
            </span>
          )}
          {live === null ? <span className="conductor-sub conductor-line">{t("not running")}</span> : <Usage live={live} />}
        </span>
      </button>
    </li>
  );
}

export function ConductorSessions({ response, selected, onSelect }: { response: Configured; selected: string | null; onSelect(title: string): void }) {
  const t = useT();
  const sessions = sortSessions(response.dashboard?.sessions ?? [], response.panes);
  const claimed = new Set(sessions.flatMap((session) => paneOf(session, response.panes)?.pane_id ?? []));
  const strays = Object.values(response.panes).filter((pane) => pane.waiting && !claimed.has(pane.pane_id));
  return (
    <section className="conductor-panel" aria-label={t("Sessions")}>
      {sessions.length === 0 && response.dashboard !== null && <p className="conductor-muted">{t("No sessions yet")}</p>}
      <ul className="conductor-list">
        {sessions.map((session) => <Row key={session.title} session={session} response={response} selected={selected === session.title} onSelect={onSelect} />)}
      </ul>
      {strays.length > 0 && (
        <ul className="conductor-list">
          {strays.map((pane) => (
            <li key={pane.pane_id} className="conductor-stray">
              <ToneMark tone="waiting" label={t("waits on you")} />
              <span className="conductor-sub conductor-wrap">{t("pane {pane}", { pane: pane.pane_id })}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
