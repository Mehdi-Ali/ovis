import "./ConductorResources.css";
import type { ConductorDashboardResponse, ConductorDocument, UsageLine } from "../../shared/conductor-dashboard.ts";
import { useT } from "../lib/i18n.ts";
import { formatResetIn } from "../lib/usage.ts";

type Configured = Extract<ConductorDashboardResponse, { configured: true }>;

const gb = (mb: number): string => (mb / 1024).toFixed(1);

function Meter({ label, percent, stop, detail }: { label: string; percent: number; stop?: number | undefined; detail?: string | null | undefined }) {
  const t = useT();
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className="conductor-meter">
      <span className="conductor-meter-label">{label}</span>
      <span className="conductor-meter-value">{value}%</span>
      <span className="conductor-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={`${value}%`}>
        <span className="conductor-bar-fill" style={{ width: `${value}%` }} />
        {stop !== undefined && <span className="conductor-bar-stop" style={{ left: `${Math.min(100, stop)}%` }} />}
      </span>
      {(stop !== undefined || detail) && <span className="conductor-sub conductor-meter-note">{[stop === undefined ? null : t("stop at {n}%", { n: stop }), detail].filter(Boolean).join(" · ")}</span>}
    </div>
  );
}

function Failed({ text }: { text: string }) {
  return <p className="conductor-muted">{text}</p>;
}

export function ConductorResources({ response, now }: { response: Configured; now: number }) {
  const t = useT();
  const { usage, dashboard } = response;
  const limits = dashboard?.conductor?.limits;
  const reset = (line: UsageLine): string | null => { const left = formatResetIn(line.resets_at, now); return left === null ? null : t("reset in {time}", { time: left }); };
  const resources: ConductorDocument["resources"] | null = dashboard?.resources ?? null;
  const gpu = resources?.gpu;
  const holds = dashboard?.conductor?.holds ?? [];
  return (
    <div className="conductor-panel">
      <section className="conductor-res" aria-label={t("Plan limits")}>
        <h2 className="conductor-detail-h">{t("Plan limits")}</h2>
        {"error" in usage ? <Failed text={usage.error} /> : (
          <>
            {usage.five_hour !== null && <Meter label={t("5-hour limit")} percent={usage.five_hour.used_percent} stop={limits?.fiveHourStop} detail={reset(usage.five_hour)} />}
            {usage.week !== null && <Meter label={t("Weekly limit")} percent={usage.week.used_percent} stop={limits?.weekStop} detail={reset(usage.week)} />}
            {usage.five_hour === null && usage.week === null && <Failed text={t("No plan limits reported")} />}
            {usage.problem !== null && <Failed text={usage.problem} />}
          </>
        )}
        {limits?.note !== undefined && <Failed text={limits.note} />}
      </section>
      {resources !== null && gpu !== undefined && resources.ram !== undefined && (
        <>
          <section className="conductor-res" aria-label={t("GPU memory")}>
            <h2 className="conductor-detail-h">{t("GPU memory")}</h2>
            {"error" in gpu ? <Failed text={gpu.error} /> : (
              <>
                <Meter label={t("{used} of {total} GB", { used: gb(gpu.usedMb), total: gb(gpu.totalMb) })} percent={gpu.totalMb > 0 ? (gpu.usedMb / gpu.totalMb) * 100 : 0} detail={gpu.apps.length > 0 ? gpu.apps.join(", ") : null} />
              </>
            )}
            {holds.map((hold) => (
              <p key={hold.resource} className="conductor-sub conductor-wrap">
                {t("{resource} held by {holder}", { resource: hold.resource, holder: hold.holder })}{hold.waiting.length > 0 && ` · ${t("waiting: {names}", { names: hold.waiting.join(", ") })}`}
              </p>
            ))}
          </section>
          <section className="conductor-res" aria-label={t("PC memory")}>
            <h2 className="conductor-detail-h">{t("PC memory")}</h2>
            {"error" in resources.ram ? <Failed text={resources.ram.error} /> : <p className="conductor-meter-value">{t("{free} of {total} GB free", { free: gb(resources.ram.freeMb), total: gb(resources.ram.totalMb) })}</p>}
          </section>
          <section className="conductor-res" aria-label={t("Open editors")}>
            <h2 className="conductor-detail-h">{t("Open editors")}</h2>
            {"error" in resources.editors ? <Failed text={resources.editors.error} /> : resources.editors.length === 0 ? <Failed text={t("Nothing to show here")} /> : (
              <ul className="conductor-plain">{resources.editors.map((editor) => <li key={editor.pid} className="conductor-wrap">{editor.project} <span className="conductor-sub">{editor.worktree}</span></li>)}</ul>
            )}
          </section>
        </>
      )}
      {dashboard?.conductor != null && (
        <>
          <section className="conductor-res" aria-label={t("Asset owners")}>
            <h2 className="conductor-detail-h">{t("Asset owners")}</h2>
            {dashboard.conductor.assets.length === 0 ? <Failed text={t("Nothing to show here")} /> : <ul className="conductor-plain">{dashboard.conductor.assets.map((asset) => <li key={asset.path} className="conductor-wrap">{asset.path} <span className="conductor-sub">{asset.owner}{asset.order !== undefined && ` · ${asset.order}`}</span></li>)}</ul>}
          </section>
          <section className="conductor-res" aria-label={t("Pin lanes")}>
            <h2 className="conductor-detail-h">{t("Pin lanes")}</h2>
            {dashboard.conductor.pins.length === 0 ? <Failed text={t("Nothing to show here")} /> : <ul className="conductor-plain">{dashboard.conductor.pins.map((pin) => <li key={pin.lane} className="conductor-wrap">{pin.lane} <span className="conductor-sub">{pin.owner}</span></li>)}</ul>}
          </section>
        </>
      )}
    </div>
  );
}
