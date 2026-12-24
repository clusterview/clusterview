import { needsAttention } from "../health.ts";
export { needsAttention } from "../health.ts";
import type { Category, Service, Snapshot } from "../api";

/** Namespaces whose services are all plumbing are tucked away by default. */
const systemCategories = new Set<Category>(["platform", "network", "dns", "monitoring", "security", "storage"]);

export function isSystemNamespace(ns: string, services: Service[]) {
  if (ns.startsWith("kube-")) return true;
  const inNs = services.filter((s) => s.namespace === ns);
  return inNs.length > 0 && inNs.every((s) => systemCategories.has(s.category));
}


export interface MapGraph {
  services: Service[];
  namespaces: string[];
  edges: { id: string; from: string; to: string; label?: string }[];
  /** Services with Ingress entrypoints, reached from the "Internet" node. */
  entry: { id: string; label: string }[];
  hiddenCount: number;
}

export const INTERNET = "internet";

/** What the map shows: every service except tucked-away system ones, which
 *  still appear when something's wrong with them. */
export function buildGraph(snap: Snapshot, showSystem: boolean, selectedId?: string | null): MapGraph {
  const system = new Set(
    [...new Set(snap.services.map((s) => s.namespace))].filter((ns) => isSystemNamespace(ns, snap.services)),
  );
  const services = snap.services.filter((s) => showSystem || s.id === selectedId || !system.has(s.namespace) || needsAttention(s));
  const visible = new Set(services.map((s) => s.id));
  const namespaces = [...new Set(services.map((s) => s.namespace))];

  const edges: MapGraph["edges"] = snap.links
    .filter((l) => visible.has(l.from) && visible.has(l.to))
    .map((l) => ({ id: `${l.from}->${l.to}`, from: l.from, to: l.to,
      label: l.rabbitmqVhost ? `vhost ${l.rabbitmqVhost}` : undefined }));

  // Outside traffic goes through the ingress controller when there's one to
  // pin it on: Internet → NGINX Ingress → storefront.
  const controllers = services.filter((s) => s.category === "ingress");
  const controllerFor = (cls?: string) =>
    controllers.find((c) => cls && `${c.name} ${c.title}`.toLowerCase().includes(cls.toLowerCase())) ??
    (controllers.length === 1 ? controllers[0] : undefined);

  const entry: MapGraph["entry"] = [];
  const routed = new Set<string>();
  for (const s of services) {
    for (const e of s.entrypoints) {
      const label = `${e.host ?? "*"}${e.path && e.path !== "/" ? e.path : ""}`;
      const via = controllerFor(e.class);
      if (via && via.id !== s.id) {
        routed.add(via.id);
        const id = `${via.id}->${s.id}`;
        const existing = edges.find((x) => x.id === id);
        if (existing) existing.label = [existing.label, label].filter(Boolean).join(", ");
        else edges.push({ id, from: via.id, to: s.id, label });
      } else {
        const existing = entry.find((x) => x.id === s.id);
        if (existing) existing.label += `, ${label}`;
        else entry.push({ id: s.id, label });
      }
    }
  }
  for (const id of routed) if (!entry.some((x) => x.id === id)) entry.push({ id, label: "" });

  return { services, namespaces, edges, entry, hiddenCount: snap.services.length - services.length };
}

/** Keep only direct connections, including ingress routes. This is a display
 * filter over discovered relationships, never an inferred transitive call. */
export function connectedGraph(graph: MapGraph, selectedId: string): MapGraph {
  const connected = new Set([selectedId]);
  const edges = graph.edges.filter((edge) => edge.from === selectedId || edge.to === selectedId);
  for (const edge of edges) connected.add(edge.from).add(edge.to);
  const services = graph.services.filter((service) => connected.has(service.id));
  return {
    services,
    namespaces: [...new Set(services.map((service) => service.namespace))],
    edges,
    entry: graph.entry.filter((entry) => entry.id === selectedId),
    hiddenCount: graph.hiddenCount + graph.services.length - services.length,
  };
}

/** A dependency is shared only when the same service has callers in more
 * than one visible namespace. Two different services may share a namespace. */
export function sharedDependencies(graph: MapGraph) {
  const byID = new Map(graph.services.map(service => [service.id, service.namespace]));
  const firstCaller = new Map<string, string>();
  const shared = new Set<string>();
  for (const edge of graph.edges) {
    const ns = byID.get(edge.from);
    if (!ns) continue;
    if (firstCaller.has(edge.to) && firstCaller.get(edge.to) !== ns) shared.add(edge.to);
    firstCaller.set(edge.to, ns);
  }
  return shared;
}

/** A key that changes only when the shape of the map does, so status updates
 *  never move boxes around. */
export function shapeKey(g: MapGraph) {
  return JSON.stringify([g.services.map((s) => s.id).sort(), g.edges.map((e) => e.id).sort(), g.entry.map((e) => e.id).sort()]);
}
