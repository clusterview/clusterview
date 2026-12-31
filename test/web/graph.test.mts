import assert from "node:assert/strict";
import test from "node:test";
import { attentionLabel } from "../../web/src/health.ts";
import { buildGraph, connectedGraph, shapeKey, sharedDependencies } from "../../web/src/map/graph.ts";
import type { Service, Snapshot } from "../../web/src/api.ts";
import { environmentChoices, filterSnapshot, initialScope, namespaceName, toggleNamespace } from "../../web/src/environments.ts";

function service(id: string, namespace = "shop", category: Service["category"] = "app"): Service {
  return { id, namespace, category, name: id, title: id, status: "healthy", desired: 1, ready: 1, workloads: [], problems: [], addresses: [], entrypoints: [] };
}
function snapshot(services: Service[], pairs: [string, string][]): Snapshot {
  return { services, links: pairs.map(([from, to]) => ({ from, to, via: to, evidence: "env API_URL" })), workloads: [], version: 1, fetchedAt: "", summary: { services: services.length, workloads: 0, needAttention: 0, pods: 0, readyPods: 0, restarts: 0, namespaces: 1 } };
}

test("connection focus includes both directions and excludes unrelated and transitive routes", () => {
  const services = [service("selected"), service("caller"), service("database", "data", "database"), service("indirect"), service("unrelated")];
  services[1].entrypoints = [{ host: "example.test", ingress: "shop/web", tls: true }];
  const graph = buildGraph(snapshot(services, [["caller", "selected"], ["selected", "database"], ["database", "indirect"], ["caller", "database"]]), true);
  const focused = connectedGraph(graph, "selected");
  assert.deepEqual(focused.services.map((item) => item.id), ["selected", "caller", "database"]);
  assert.deepEqual(focused.edges.map((edge) => edge.id), ["caller->selected", "selected->database"]);
  assert.equal(focused.entry.length, 0, "an upstream service's ingress is not a direct connection of the selection");
  assert.equal(focused.hiddenCount, 2);
  assert.equal(graph.services.length, 5, "focusing must not mutate the full graph");
});

test("focus retains an ingress directly attached to the selected service", () => {
  const selected = service("selected");
  selected.entrypoints = [{ host: "example.test", path: "/api", ingress: "shop/web", tls: true }];
  const focused = connectedGraph(buildGraph(snapshot([selected], []), true), "selected");
  assert.deepEqual(focused.entry, [{ id: "selected", label: "example.test/api" }]);
});

test("search selection reveals a hidden cluster service without revealing other healthy system services", () => {
  const graph = buildGraph(snapshot([service("web"), service("metrics", "monitoring", "monitoring"), service("traces", "monitoring", "monitoring")], []), false, "metrics");
  assert.deepEqual(graph.services.map((item) => item.id), ["web", "metrics"]);
  assert.equal(graph.hiddenCount, 1);
});

test("health and label changes preserve the layout key", () => {
  const state = snapshot([service("web"), service("database")], [["web", "database"]]);
  const before = shapeKey(buildGraph(state, true));
  state.services[0].status = "down";
  state.services[0].title = "Longer updated name";
  assert.equal(shapeKey(buildGraph(state, true)), before);
});

test("an environment includes only its own services and optional direct dependencies", () => {
  const source = snapshot([service("ops", "operations"), service("rc", "release"), service("mq", "data", "queue"),
    service("other", "data"), service("indirect", "more")],
    [["ops", "mq"], ["rc", "mq"], ["mq", "indirect"], ["rc", "ops"]]);
  source.links[0].rabbitmqVhost = "/";
  assert.deepEqual([...sharedDependencies(buildGraph(source, true))], ["mq"]);
  source.services[1].status = "down";
  source.services[2].status = "degraded";
  source.services[0].workloads = ["ops-work"];
  source.workloads = [
    { id: "ops-work", pods: [{ ready: true, restarts: 2 }, { ready: false, restarts: 1 }] },
    { id: "other-work", pods: [{ ready: true, restarts: 9 }] },
  ] as Snapshot["workloads"];
  const { snapshot: filtered, outside } = filterSnapshot(source, "operations", true);
  assert.deepEqual([...outside], ["data"]);
  assert.deepEqual(filtered.services.map(s => s.id), ["ops", "mq"]);
  assert.deepEqual(filtered.links, [source.links[0]]);
  assert.equal(sharedDependencies(buildGraph(filtered, true)).size, 0);
  assert.deepEqual(filtered.summary, { services: 2, workloads: 1, needAttention: 1, pods: 2, readyPods: 1, restarts: 3, namespaces: 2 });
  assert.equal(buildGraph(filtered, true).edges[0].label, "vhost /");
  const isolated = filterSnapshot(source, "operations", false).snapshot;
  assert.deepEqual(isolated.services.map(s => s.id), ["ops"]);
  assert.equal(isolated.links.length, 0);
  assert.equal(filterSnapshot(source, "", false).snapshot, source);
  assert.equal(source.services.length, 5);
});

test("prefix groups follow live previews and expired selections stay empty", () => {
  const config = { environments: { staging: "Staging", "pr-*": "Previews" } };
  const source = snapshot([service("s", "staging"), service("preview", "pr-14"), service("other", "system")], []);
  assert.deepEqual(environmentChoices(["pr-14", "system", "staging"], config), ["*", "staging", "pr-*", "pr-14"]);
  assert.equal(namespaceName("pr-14"), "PR #14");
  assert.equal(namespaceName("constructor"), "constructor");
  assert.equal(filterSnapshot(source, "*", false, config).snapshot.services.length, 2);
  assert.equal(filterSnapshot(source, "pr-1", true).snapshot.services.length, 0);
  source.services.push(service("new", "pr-15"));
  assert.equal(filterSnapshot(source, "pr-*", false).snapshot.services.length, 2);
  assert.equal(filterSnapshot(source, "pr-14,staging", false).snapshot.services.length, 2);
  assert.equal(toggleNamespace("pr-*", "pr-14", ["staging", "pr-14", "pr-15"]), "pr-15");
  assert.equal(toggleNamespace("staging", "pr-15", ["staging", "pr-15"]), "pr-15,staging");
});

test("service links override the saved scope, and an explicit reset overrides the default", () => {
  const config = { defaultNamespace: "staging" };
  assert.equal(initialScope(new URLSearchParams(), null, config), "staging");
  assert.equal(initialScope(new URLSearchParams(), "pr-12", config), "pr-12");
  assert.equal(initialScope(new URLSearchParams("namespace="), "pr-12", config), "");
  assert.equal(initialScope(new URLSearchParams("namespace=release"), "pr-12", config), "release");
  assert.equal(initialScope(new URLSearchParams("select=service"), "pr-12", config), "");
});

test("alerts follow the namespace filter and failed reads stay visible", () => {
  const s = service("api");
  s.alerts = [{ name: "Offline", severity: "critical" }];
  const source = snapshot([s, service("db", "data")], []);
  source.alerts = { source: "Prometheus", available: true, unmatched: [
    { name: "Other", namespace: "data" }, { name: "Global" }, { name: "Extra", namespace: "shop" },
  ] };
  const scoped = filterSnapshot(source, "shop", false).snapshot;
  assert.equal(scoped.summary.needAttention, 1);
  assert.equal(attentionLabel(scoped, 1), "1 service · 2 firing alerts");
  assert.deepEqual(scoped.alerts?.unmatched?.map(a => a.name), ["Extra"]);
  assert.equal(attentionLabel(source, 1), "1 service · 4 firing alerts");
  const other = filterSnapshot(source, "data", false).snapshot;
  assert.equal(attentionLabel(other, 0), "1 firing alert");
  source.alerts = { source: "Prometheus", available: false };
  assert.equal(attentionLabel(source, 0), "Alerts unavailable");
});
