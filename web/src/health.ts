import type { FiringAlert, Problem, Snapshot, PodState, ResourceReading, Service, Status } from "./api";

export type Tone = Status | "warning" | "critical";

export function alertTone(alert: FiringAlert) {
  return alert.severity === "critical" ? "critical" : "warning";
}

export function leadingProblem(s: Service): Problem | undefined {
  const local = s.problems.find(p => p.severity === "critical") ?? s.problems[0];
  if (local?.severity === "critical" || !s.alerts?.length) return local;
  const alert = s.alerts.find(a => alertTone(a) === "critical") ?? s.alerts[0];
  if (local && alertTone(alert) === "warning") return local;
  return { kind: "alert", title: alert.name, severity: alertTone(alert), detail: alert.summary || alert.resource };
}

export function attentionLabel(snapshot: Snapshot, services: number) {
  const count = snapshot.services.reduce((n, s) => n + (s.alerts?.length ?? 0), snapshot.alerts?.unmatched?.length ?? 0);
  const alerts = snapshot.alerts?.available === false ? "Alerts unavailable" :
    count ? `${count} firing alert${count === 1 ? "" : "s"}` : "";
  const needs = services ? `${services} service${services === 1 ? "" : "s"}` : "";
  if (alerts) return [needs, alerts].filter(Boolean).join(" · ");
  if (needs) return needs + (services === 1 ? " needs attention" : " need attention");
  return undefined;
}

/** Availability remains separate: a ready pod can still have critical health. */
export function toneOf(s: Service): Tone {
  if (s.status === "down" || s.status === "degraded") return s.status;
  const issue = leadingProblem(s);
  if (issue) return issue.severity;
  if (s.status === "idle" || s.status === "unknown") return s.status;
  return s.health?.state ?? "healthy";
}

export function needsAttention(s: Service): boolean {
  const tone = toneOf(s);
  return tone === "down" || tone === "degraded" || tone === "warning" || tone === "critical";
}

export function healthReason(s: Service): string | undefined {
  const issue = leadingProblem(s);
  if (issue) return issue.title;
  if (!s.health) return undefined;
  const missingQueue = s.health.queues?.find((q) => q.state === "unknown");
  if (missingQueue) return `${missingQueue.queue || "Queue discovery"}: ${missingQueue.reason}`;
  const missing = [s.health.cpu, s.health.memory, s.health.disk].find((r) => r?.state === "unknown");
  return missing?.reason;
}

export function meterWidth(r?: Pick<ResourceReading, "percent">): number {
  return r?.percent !== undefined && Number.isFinite(r.percent) ? Math.max(0, Math.min(100, r.percent)) : 0;
}

export type PodMetric = "cpu" | "memory";
type ResourceAlert = "warning" | "critical";

export function summarizePodResource(pod: PodState, metric: PodMetric) {
  const containers = pod.resources ?? [];
  let measured = containers.length > 0;
  let limited = containers.length > 0;
  let usage = 0;
  let limit = 0;
  let alert: ResourceAlert | undefined;

  for (const container of containers) {
    const reading = container[metric];
    if (reading.usage === undefined) measured = false;
    else usage += reading.usage;
    if (reading.limit === undefined || reading.limit <= 0) limited = false;
    else limit += reading.limit;

    const throttling = metric === "cpu" ? container.throttling?.state : undefined;
    if (reading.state === "critical" || throttling === "critical") alert = "critical";
    else if (!alert && (reading.state === "warning" || throttling === "warning")) alert = "warning";
  }

  return {
    usage: measured ? usage : undefined,
    percent: measured && limited ? (usage / limit) * 100 : undefined,
    alert,
  };
}
