import type { Navigation, Snapshot } from "./api";
import { needsAttention } from "./health.ts";

// Keep the same namespace tint across filters and live updates.
export function namespaceColor(ns: string) {
  let hash = 0;
  for (const char of ns) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 5;
}

// Empty means the original cluster view. "*" means every configured app
// environment, which deliberately excludes unrelated platform namespaces.
export function matchesNamespace(ns: string, selector: string) {
  return selector.endsWith("*") ? ns.startsWith(selector.slice(0, -1)) : ns === selector;
}

export function namespaceName(ns: string, config?: Navigation) {
  const labels = config?.environments;
  if (labels && Object.hasOwn(labels, ns)) return labels[ns];
  if (/^pr-\d+$/.test(ns)) return "PR #" + ns.slice(3);
  if (ns === "pr-*") return "All PR previews";
  return ns;
}

export function scopeName(scope: string, config?: Navigation) {
  if (!scope) return "All namespaces";
  if (scope === "*") return "All environments";
  return scope.split(",").map(ns => namespaceName(ns, config)).join(", ");
}

export function environmentChoices(namespaces: string[], config?: Navigation) {
  const patterns = Object.keys(config?.environments ?? {});
  const choices = new Set<string>();
  if (patterns.length) choices.add("*");
  for (const pattern of patterns) {
    choices.add(pattern);
    for (const ns of namespaces) if (matchesNamespace(ns, pattern)) choices.add(ns);
  }
  if (namespaces.some(ns => /^pr-\d+$/.test(ns))) choices.add("pr-*");
  return [...choices];
}

// Resolve groups against each new snapshot, so previews can appear and expire
// while the view is open. An empty result must never broaden the selection.
export function filterSnapshot(source: Snapshot, scope: string, dependencies: boolean, config?: Navigation) {
  if (!scope) return { snapshot: source, outside: new Set<string>() };
  const patterns = scope === "*" ? Object.keys(config?.environments ?? {}) : scope.split(",");
  const inside = new Set(source.services.filter(s => patterns.some(p => matchesNamespace(s.namespace, p))).map(s => s.id));
  const visible = new Set(inside);
  if (dependencies) {
    // One outgoing hop only. Sharing a broker must not pull in its other clients.
    for (const link of source.links) if (inside.has(link.from)) visible.add(link.to);
  }
  const services = source.services.filter(s => visible.has(s.id));
  const outside = new Set(services.filter(s => !inside.has(s.id)).map(s => s.namespace));
  const links = source.links.filter(l => inside.has(l.from) && visible.has(l.to));
  const workloadIDs = new Set(services.flatMap(s => s.workloads));
  const workloads = source.workloads.filter(w => workloadIDs.has(w.id));
  const summary = {
    services: services.length, workloads: workloads.length, namespaces: new Set(services.map(s => s.namespace)).size,
    needAttention: services.filter(needsAttention).length, pods: 0, readyPods: 0, restarts: 0,
  };
  for (const workload of workloads) {
    for (const pod of workload.pods) {
      summary.pods++;
      if (pod.ready) summary.readyPods++;
      summary.restarts += pod.restarts;
    }
  }
  const alerts = source.alerts && {
    ...source.alerts,
    unmatched: source.alerts.unmatched?.filter(({ namespace }) => namespace && patterns.some(p => matchesNamespace(namespace, p))),
  };
  return { snapshot: { ...source, services, workloads, links, summary, alerts }, outside };
}

// Storage is per installation and context. A deep link to a service takes
// precedence over a previous visit's filter.
export function initialScope(query: URLSearchParams, saved: string | null, config?: Navigation) {
  if (query.has("select")) return "";
  return query.get("namespace") ?? saved ?? config?.defaultNamespace ?? "";
}

export function toggleNamespace(scope: string, ns: string, namespaces: string[], config?: Navigation) {
  const selectors = scope === "*" ? Object.keys(config?.environments ?? {}) : scope.split(",");
  const chosen = new Set(namespaces.filter(n => selectors.some(p => matchesNamespace(n, p))));
  if (chosen.has(ns)) chosen.delete(ns);
  else chosen.add(ns);
  return [...chosen].sort().join(",");
}
