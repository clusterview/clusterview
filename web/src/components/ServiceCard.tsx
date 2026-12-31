import type { PodState, Service, Workload } from "../api";
import { describeSchedule } from "../format-cron";
import { CategoryIcon } from "./CategoryIcon";

import { healthReason, leadingProblem, toneOf } from "../health";
import { ResourceBars } from "./ResourceHealth";
export { toneOf } from "../health";
export type { Tone } from "../health";

const MAX_PIPS = 12;

/** One small square per pod: green ready, red stuck, amber starting. */
export function PodPips({ pods, desired }: { pods: PodState[]; desired: number }) {
  const shown = pods.slice(0, MAX_PIPS);
  const missing = Math.max(0, Math.min(desired, MAX_PIPS) - shown.length);
  return (
    <span className="cv-pips" aria-hidden>
      {shown.map((p) => (
        <span key={p.name} className={`cv-pip ${p.ready ? "is-ready" : p.stuck ? "is-stuck" : "is-starting"}`} />
      ))}
      {Array.from({ length: missing }, (_, i) => (
        <span key={`m${i}`} className="cv-pip is-missing" />
      ))}
      {pods.length > MAX_PIPS && <span className="cv-pips-more">+{pods.length - MAX_PIPS}</span>}
    </span>
  );
}

interface Props {
  service: Service;
  workloads: Workload[];
  selected?: boolean;
  showNamespace?: boolean;
  shared?: boolean;
  dimmed?: boolean;
  /** Set when a service this one calls is broken. */
  dependsOnBroken?: string;
}

export function ServiceCard({ service: s, workloads, selected, showNamespace, shared, dimmed, dependsOnBroken }: Props) {
  const tone = toneOf(s);
  const pods = workloads.filter((w) => w.kind !== "Job" && w.kind !== "CronJob").flatMap((w) => w.pods);
  const problem = leadingProblem(s);
  const showName = s.title !== s.name;
  const schedule = workloads.find((w) => w.schedule);

  let line: React.ReactNode;
  if (problem && (tone === "down" || tone === "degraded" || tone === "warning" || tone === "critical")) {
    line = <span className={`cv-card-problem is-${problem.severity}`}>{problem.title}</span>;
  } else if (healthReason(s)) {
    line = <span className="cv-card-desc">{healthReason(s)}</span>;
  } else if (dependsOnBroken) {
    line = <span className="cv-card-problem is-warning">{dependsOnBroken} is down</span>;
  } else if (schedule?.schedule) {
    line = <span className="cv-card-desc">{describeSchedule(schedule.schedule)}</span>;
  } else {
    line = <span className="cv-card-desc">{s.description ?? ""}</span>;
  }

  return (
    <article
      className={`cv-card is-${tone}${selected ? " is-selected" : ""}${dimmed ? " is-dimmed" : ""}`}
      aria-label={`${s.title}: ${tone}${problem ? `, ${problem.title}` : ""}`}
    >
      {tone === "down" && <span className="cv-card-alarm" aria-hidden />}
      <header className="cv-card-head">
        <CategoryIcon category={s.category} />
        <div className="cv-card-titles">
          <h3 className="cv-card-title" title={s.title}>{s.title}</h3>
          <p className="cv-card-sub" title={`${s.namespace}/${s.name} · ${s.managedBy?.kind ?? workloads[0]?.kind ?? ""}`}>
            {shared && <><strong title="Called from multiple namespaces">Shared</strong><span className="cv-dot-sep" /></>}
            {showNamespace && <><span>{s.namespace}</span><span className="cv-dot-sep" /></>}
            {showName && <span className="cv-mono">{s.name}</span>}
            {showName && <span className="cv-dot-sep" />}
            <span>{s.managedBy ? s.managedBy.kind : (workloads[0]?.kind ?? "")}</span>
          </p>
        </div>
        <span className={`cv-status is-${tone}`} aria-hidden />
      </header>
      {s.health && <ResourceBars health={s.health} />}
      {!!s.health?.queues?.length && <div className="cv-card-queue" title={s.health.queues.map((q) => `${q.queue}: ${q.reason}`).join("; ")}>
        {s.health.queues[0].ready === undefined ? "Queue: no data" : `${s.health.queues[0].ready.toLocaleString()} waiting`}
        {s.health.queues[0].consumers !== undefined && <> · {s.health.queues[0].consumers} consumers</>}
        {s.health.queues[0].processRate !== undefined && <> · {s.health.queues[0].processRate.toFixed(1)}/s</>}
        {s.health.queues.length > 1 && <> · +{s.health.queues.length - 1} queues</>}
      </div>}
      {s.category === "queue" && !s.health?.queues?.length && <div className="cv-card-queue">Queue flow: not monitored</div>}
      <footer className="cv-card-foot" title={problem?.detail ?? dependsOnBroken ?? s.description}>
        {s.desired > 0 && !schedule && (
          <span className="cv-replicas">
            <PodPips pods={pods} desired={s.desired} />
            <span className="cv-replicas-count">
              {s.ready}/{s.desired}
            </span>
          </span>
        )}
        {line}
      </footer>
    </article>
  );
}
