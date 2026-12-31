import type { PodState, Service } from "../api";
import { ResourceHistory, ResourceMeter } from "../components/ResourceHealth";
import { age } from "../format";
import { PodResources } from "./PodResources";

const number = (n?: number) => n === undefined ? "No data" : n.toLocaleString(undefined, { maximumFractionDigits: 1 });

export function HealthDetails({ service, pods }: { service: Service; pods: PodState[] }) {
  const h = service.health;
  const queues = h?.queues ?? [];
  if (!h && !pods.length) return null;
  return <section className="cv-section">
    <div className="cv-pod-resource-header">
      <h3>Resources</h3>
      {pods.length > 0 && <span className="cv-muted">{pods.length} {pods.length === 1 ? "pod" : "pods"}</span>}
    </div>
    <PodResources pods={pods} health={h} />
    {h?.disk && <details className="cv-resource-volume">
      <summary>Persistent volume{h.disk.subject && <> <span className="cv-note cv-mono">{h.disk.subject}</span></>}</summary>
      <ResourceMeter label="Disk" reading={h.disk} />
      <ResourceHistory label="Disk" reading={h.disk} />
    </details>}
    {h && service.category === "queue" && !queues.length && <p className="cv-note">Queue flow is not monitored. Configure a RabbitMQ queue in monitoring to inspect message processing.</p>}
    {queues.length > 0 && <><h3 className="cv-resource-queue-heading">RabbitMQ queues</h3>{queues.map((q) => <div className={`cv-queue-health is-${q.state}`} key={JSON.stringify([q.job, q.vhost, q.queue, q.brokerLabels ?? {}])}>
      <p className="cv-queue-title">{q.queue || "Queue discovery"}</p><p className="cv-note">{q.vhost} · {q.state}</p><p>{q.reason}</p>
      <dl className="cv-queue-stats">
        <div><dt>Waiting</dt><dd>{number(q.ready)}</dd></div><div><dt>Unacknowledged</dt><dd>{number(q.unacked)}</dd></div>
        <div><dt>Incoming / second</dt><dd>{number(q.publishRate)}</dd></div><div><dt>{q.ackMode === "auto" ? "Auto-delivered" : "Acknowledged"} / second</dt><dd>{number(q.processRate)}</dd></div>
        <div><dt>Consumers</dt><dd>{number(q.consumers)}{q.minConsumers ? <span className="cv-muted"> · minimum {number(q.minConsumers)}</span> : null}</dd></div><div><dt>Last observation</dt><dd>{q.observedAt ? `${age(q.observedAt)} ago` : "No data"}</dd></div>
      </dl><p className="cv-note">Growing/stalled backlog: warn at {number(q.warningMessages)}, critical at {number(q.criticalMessages)}. Prometheus job: {q.job}.</p>
    </div>)}</>}
  </section>;
}
