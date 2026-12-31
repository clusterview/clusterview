import assert from "node:assert/strict";
import test from "node:test";
import type { PodState, ResourceReading, Service, ServiceHealth } from "../../web/src/api.ts";
import { healthReason, leadingProblem, meterWidth, needsAttention, summarizePodResource, toneOf } from "../../web/src/health.ts";
import { buildGraph } from "../../web/src/map/graph.ts";

const resource: ResourceReading = { state: "healthy", usage: 20, limit: 100, percent: 20, source: "metrics-server", unit: "bytes", reason: "Within thresholds" };
const health: ServiceHealth = { state: "healthy", cpu: resource, memory: resource, checks: {} };
function service(): Service { return { id: "Pod/monitoring/metrics", namespace: "monitoring", name: "metrics", title: "Metrics", category: "monitoring", status: "healthy", ready: 1, desired: 1, workloads: [], problems: [], addresses: [], entrypoints: [], health }; }

test("ready services show critical resources and enter the attention list", () => {
  const s = service();
  s.health = { ...health, state: "critical" };
  s.problems = [{ kind: "resource-memory", severity: "critical", title: "Memory almost full" }];
  assert.equal(toneOf(s), "critical");
  assert.equal(s.status, "healthy", "availability stays separate");
  assert.equal(needsAttention(s), true);
  const graph = buildGraph({ services: [s], links: [], workloads: [], version: 1, fetchedAt: "", summary: {} } as any, false);
  assert.equal(graph.services.length, 1, "resource failures reveal hidden cluster services");
});

test("unknown resources don't appear healthy or suppress availability failures", () => {
  const s = service();
  s.health = { ...health, state: "unknown", memory: { ...resource, state: "unknown", percent: undefined, reason: "Memory metrics stale" } };
  assert.equal(toneOf(s), "unknown");
  assert.equal(healthReason(s), "Memory metrics stale");
  s.status = "down";
  assert.equal(toneOf(s), "down");
  s.status = "idle";
  assert.equal(toneOf(s), "idle");
});

test("warnings colour cards without falsely calling pods down", () => {
  const s = service();
  s.problems = [{ kind: "resource-disk", severity: "warning", title: "Disk filling up" }];
  assert.equal(toneOf(s), "warning");
  assert.equal(healthReason(s), "Disk filling up");
  assert.equal(needsAttention(s), true);
});

test("meters clamp geometry while retaining over-limit values in the reading", () => {
  assert.equal(meterWidth({ ...resource, percent: 120 }), 100);
  assert.equal(meterWidth({ ...resource, percent: -1 }), 0);
  assert.equal(meterWidth({ ...resource, percent: Number.NaN }), 0);
  assert.equal(meterWidth(undefined), 0);
});

test("pod percentages use combined limits and retain individual container alerts", () => {
  const app = { ...resource, usage: 90, percent: 90, state: "warning" } as const;
  const sidecar = { ...resource, usage: 0, limit: 300, percent: 0 };
  const throttling = { ...resource, state: "critical" } as const;
  const pod = {
    resources: [
      { name: "app", cpu: app, memory: app },
      { name: "sidecar", cpu: sidecar, memory: sidecar, throttling },
    ],
  } as PodState;
  assert.deepEqual(summarizePodResource(pod, "cpu"), { usage: 90, percent: 22.5, alert: "critical" });
  assert.deepEqual(summarizePodResource(pod, "memory"), { usage: 90, percent: 22.5, alert: "warning" });
});

test("a pod total requires complete usage and a percentage requires every limit", () => {
  const missingLimit = { ...resource, usage: 0, limit: undefined, percent: undefined, state: "unknown" } as const;
  const missingUsage = { ...missingLimit, usage: undefined };
  const pod = {
    resources: [
      { name: "app", cpu: resource, memory: resource },
      { name: "sidecar", cpu: missingLimit, memory: missingUsage },
    ],
  } as PodState;
  assert.deepEqual(summarizePodResource(pod, "cpu"), { usage: 20, percent: undefined, alert: undefined });
  assert.deepEqual(summarizePodResource(pod, "memory"), { usage: undefined, percent: undefined, alert: undefined });
  assert.deepEqual(summarizePodResource({ ...pod, resources: undefined }, "cpu"), {
    usage: undefined, percent: undefined, alert: undefined,
  });
});

test("a firing alert flags a ready service without creating a local incident", () => {
  const s = service();
  s.alerts = [{ name: "Slow", severity: "warning" }, { name: "Offline", severity: "critical" }];
  assert.equal(leadingProblem(s)?.title, "Offline");
  assert.equal(needsAttention(s), true);
  assert.equal(toneOf(s), "critical");
  assert.equal(s.status, "healthy");
  assert.deepEqual(s.problems, []);
  s.alerts = [];
  assert.equal(needsAttention(s), false);
});
