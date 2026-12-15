import "./ConductorQuestions.css";
import type { ConductorDashboardResponse } from "../../shared/conductor-dashboard.ts";
import { questionBuckets, type Item } from "../lib/conductorDashboard.ts";
import { useT } from "../lib/i18n.ts";
import { questionWord } from "./ConductorSessionDetail.tsx";

type Configured = Extract<ConductorDashboardResponse, { configured: true }>;

function QuestionItem({ item, showStatus }: { item: Item; showStatus: boolean }) {
  const t = useT();
  const { question } = item;
  const lost = question !== null && (question.unknown || question.text === null);
  return (
    <li className="conductor-q">
      <span className="conductor-sub conductor-wrap">{item.session}</span>
      <span className="conductor-q-text conductor-wrap">
        {question === null ? (item.kind === "permission" ? t("waits for a permission") : t("waits for an answer"))
          : lost ? <>{t("unknown question")} <code>{question.id}</code></> : question.text}
      </span>
      {question !== null && !lost && question.options.length > 0 && <span className="conductor-sub conductor-wrap">{question.options.join(" / ")}</span>}
      {question?.recommended != null && <span className="conductor-sub conductor-wrap">{t("recommended: {option}", { option: question.recommended })}</span>}
      {question?.pick != null && <span className="conductor-sub conductor-wrap">{t("picked: {option}", { option: question.pick })}</span>}
      {showStatus && question !== null && <span className="conductor-sub">{questionWord(t, question)}</span>}
    </li>
  );
}

function Group({ title, items, showStatus = false, urgent = false }: { title: string; items: readonly Item[]; showStatus?: boolean; urgent?: boolean }) {
  const t = useT();
  return (
    <section className={`conductor-q-group${urgent && items.length > 0 ? " is-urgent" : ""}`} aria-label={title}>
      <h2 className="conductor-detail-h">{title}</h2>
      {items.length === 0 ? <p className="conductor-muted">{t("Nothing to show here")}</p> : <ul className="conductor-plain">{items.map((item, index) => <QuestionItem key={`${item.session}/${item.question?.id ?? "pane"}/${index}`} item={item} showStatus={showStatus} />)}</ul>}
    </section>
  );
}

export function ConductorQuestions({ response }: { response: Configured }) {
  const t = useT();
  const { waitingNow, open, unrelayed, decisions } = questionBuckets(response);
  return (
    <div className="conductor-panel">
      <Group title={t("Waiting on you now")} items={waitingNow} urgent />
      <Group title={t("Open questions")} items={open} showStatus />
      <Group title={t("Picks not yet relayed")} items={unrelayed} />
      <section className="conductor-q-group" aria-label={t("Latest decisions")}>
        <h2 className="conductor-detail-h">{t("Latest decisions")}</h2>
        {decisions.length === 0 ? <p className="conductor-muted">{t("Nothing to show here")}</p> : (
          <ul className="conductor-plain">
            {decisions.map((decision) => (
              <li key={`${decision.session}/${decision.id}`} className="conductor-q">
                <span className="conductor-sub conductor-wrap">{decision.session}</span>
                <span className="conductor-q-text conductor-wrap">{decision.text}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
