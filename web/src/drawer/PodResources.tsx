import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronDown, ChevronRight, TriangleAlert } from "lucide-react";
import type { PodState, ResourceReading, ServiceHealth } from "../api";
import { ResourceHistory, ResourceMeter } from "../components/ResourceHealth";
import { cpu, memory } from "../format";
import { meterWidth, summarizePodResource } from "../health";

const metrics = [
  { key: "cpu", label: "CPU", format: cpu },
  { key: "memory", label: "Memory", format: memory },
] as const;

type SortKey = "pod" | (typeof metrics)[number]["key"];
type SortDirection = "ascending" | "descending";
type MetricSummary = ReturnType<typeof summarizePodResource>;

export function PodResources({ pods, health }: { pods: PodState[]; health?: ServiceHealth }) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({ key: "pod", direction: "ascending" });

  const rows = useMemo(() => {
    const direction = sort.direction === "ascending" ? 1 : -1;
    const key = sort.key;
    const suffixCounts = new Map<string, number>();
    const rows = pods.map((pod) => {
      const suffix = pod.name.split("-").at(-1) ?? pod.name;
      suffixCounts.set(suffix, (suffixCounts.get(suffix) ?? 0) + 1);
      return { pod, suffix, cpu: summarizePodResource(pod, "cpu"), memory: summarizePodResource(pod, "memory") };
    });

    return rows.sort((a, b) => {
      const byName = a.pod.name.localeCompare(b.pod.name) || a.pod.namespace.localeCompare(b.pod.namespace);
      if (key === "pod") return direction * byName;
      const left = a[key].percent;
      const right = b[key].percent;
      if (left === undefined) return right === undefined ? byName : 1;
      if (right === undefined) return -1;
      return direction * (left - right) || byName;
    }).map(({ suffix, ...row }) => ({
      ...row,
      label: row.pod.name.length > 22 && suffix.length <= 8 && suffixCounts.get(suffix) === 1 ? `…-${suffix}` : row.pod.name,
    }));
  }, [pods, sort]);

  if (!rows.length) return <p className="cv-note">No pods to show resource usage for.</p>;

  const sortHeader = (key: SortKey, label: string) => {
    const active = sort.key === key;
    const Icon = active ? (sort.direction === "ascending" ? ArrowUp : ArrowDown) : ArrowDownUp;
    return (
      <th key={key} scope="col" aria-sort={active ? sort.direction : undefined}>
        <button type="button" className="cv-pod-resource-sort" onClick={() => setSort({
          key,
          direction: active ? (sort.direction === "ascending" ? "descending" : "ascending") : key === "pod" ? "ascending" : "descending",
        })}>
          {label} <Icon size={12} aria-hidden="true" />
        </button>
      </th>
    );
  };

  return (
    <>
      <div className="cv-pod-resource-frame">
        <table className="cv-pod-resource-table" aria-label="Resource usage by pod">
          <colgroup><col className="cv-pod-resource-name-col" /><col /><col /></colgroup>
          <thead><tr>{sortHeader("pod", "Pod")}{metrics.map(({ key, label }) => sortHeader(key, label))}</tr></thead>
          <tbody>
            {rows.map((row) => <PodResourceRow key={`${row.pod.namespace}/${row.pod.name}`} {...row} health={health} />)}
          </tbody>
        </table>
      </div>
      <p className="cv-note cv-pod-resource-caption">Pod totals · % of combined container limits</p>
    </>
  );
}

function PodResourceRow({ pod, label, cpu, memory, health }: {
  pod: PodState;
  label: string;
  cpu: MetricSummary;
  memory: MetricSummary;
  health?: ServiceHealth;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <>
      <tr className={`cv-pod-resource-row${expanded ? " is-open" : ""}`}>
        <th scope="row">
          <button type="button" className="cv-pod-resource-toggle" aria-expanded={expanded} aria-controls={detailsId}
            aria-label={`Measurements for ${pod.name}`} title={pod.name} onClick={() => setExpanded(!expanded)}>
            <Chevron size={14} aria-hidden="true" /> <span className="cv-mono">{label}</span>
          </button>
        </th>
        {metrics.map((metric) => (
          <td key={metric.key}>
            <PodResourceMeter metric={metric} summary={metric.key === "cpu" ? cpu : memory} />
          </td>
        ))}
      </tr>
      <tr id={detailsId} className="cv-pod-resource-details" hidden={!expanded}>
        {expanded && (
          <td colSpan={3}>
            <p className="cv-mono cv-pod-resource-full-name">{pod.name}</p>
            {pod.resources?.length ? pod.resources.map((container) => (
              <div className="cv-pod-resource-container" key={container.name}>
                <p className="cv-note cv-mono">{container.name}</p>
                <div className="cv-pod-resource-container-meters">
                  {metrics.map(({ key, label }) => {
                    const reading = container[key];
                    const history = health?.[key];
                    const series = history?.subject === `${pod.name}/${container.name}` ? history : reading;
                    return <div key={key}>
                      <ResourceMeter label={label} reading={reading} />
                      <ResourceHistory label={label} reading={series} />
                    </div>;
                  })}
                  {container.throttling && <ResourceMeter label="Throttled CPU periods" reading={container.throttling} />}
                </div>
              </div>
            )) : <p className="cv-note">No current container metrics.</p>}
          </td>
        )}
      </tr>
    </>
  );
}

function PodResourceMeter({ metric, summary }: { metric: (typeof metrics)[number]; summary: MetricSummary }) {
  const { usage, percent, alert } = summary;
  const state: ResourceReading["state"] = alert ?? (percent === undefined ? "unknown" : "healthy");
  const indicator = alert && `${metric.label} ${alert === "critical" ? "critical alert" : "warning"} in a container`;
  return (
    <span className={`cv-resource-meter cv-pod-resource-meter is-${state}`}>
      <span className="cv-pod-resource-values">
        <span className="cv-resource-value">{usage === undefined ? "No data" : metric.format(usage)}</span>
        {indicator && <span className="cv-pod-resource-alert" role="img" aria-label={indicator} title={indicator}>
          <TriangleAlert size={12} aria-hidden="true" />
        </span>}
        {usage !== undefined && <span className="cv-pod-resource-percent">
          {percent === undefined ? "No limit" : `${Math.round(percent)}%`}
        </span>}
      </span>
      <span className={`cv-resource-track${percent === undefined ? " is-unavailable" : ""}`} aria-hidden="true">
        {percent !== undefined && <span style={{ width: `${meterWidth(summary)}%` }} />}
      </span>
    </span>
  );
}
