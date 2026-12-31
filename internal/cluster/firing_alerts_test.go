package cluster

import (
	"testing"
	"time"
)

func TestAlertMatchesOnlyOneScopedService(t *testing.T) {
	now := time.Now()
	s := Snapshot{Services: []Service{
		{ID: "Deployment/a/api", Name: "api", Namespace: "a", Workloads: []string{"Deployment/a/api"}, Status: StatusHealthy, Addresses: []Address{{Name: "shared"}}},
		{ID: "Deployment/b/api", Name: "api", Namespace: "b"},
		{ID: "Pod/a/broker", Name: "broker", Namespace: "a", Addresses: []Address{{Name: "shared"}}},
	}, Workloads: []Workload{{ID: "Deployment/a/api", Kind: KindDeployment, Namespace: "a", Name: "api", Pods: []PodState{{Name: "api-1"}}}}}
	feed := &AlertFeed{Available: true, ObservedAt: now, Unmatched: []FiringAlert{
		{Name: "A", Namespace: "a", Labels: map[string]string{"pod": "api-1"}},
		{Name: "B", Namespace: "a", Labels: map[string]string{"deployment": "api"}},
		{Name: "C", Namespace: "a", Labels: map[string]string{"service": "shared"}},
		{Name: "D", Labels: map[string]string{"queue": "orders"}},
		{Name: "E", Namespace: "b", Labels: map[string]string{"queue": "orders"}},
		{Name: "F", Namespace: "a", Labels: map[string]string{"clusterview_service_id": "Deployment/a/api", "queue": "orders"}},
	}}
	extra := TelemetryData{Alerts: feed, Queues: []QueueHealth{{QueueTarget: QueueTarget{Queue: "orders", ServiceID: "Pod/a/broker"}}}}
	enrichHealth(&s, Objects{}, nil, extra, HealthPolicy{}, now)
	if len(s.Services[0].Alerts) != 3 || len(s.Services[1].Alerts) != 0 || len(s.Services[2].Alerts) != 1 || len(s.Alerts.Unmatched) != 2 {
		t.Fatalf("incorrect alert association: %+v", s)
	}
	if s.Services[0].Status != StatusHealthy || len(s.Services[0].Problems) != 0 || s.Summary.NeedAttention != 2 {
		t.Fatalf("wrong availability, webhook problems or count: %+v", s)
	}
	if s.Services[2].Alerts[0].Namespace != "a" || feed.Unmatched[3].Namespace != "" || feed.Unmatched[0].Labels == nil {
		t.Error("telemetry mutated or namespace missing")
	}
	for _, stale := range []bool{true, false} {
		next := Snapshot{Services: []Service{{ID: "Deployment/a/api", Namespace: "a", Name: "api"}}}
		feed.Available = stale
		enrichHealth(&next, Objects{}, nil, extra, HealthPolicy{}, now.Add(3*time.Minute))
		if next.Alerts.Available || len(next.Services[0].Alerts) != 0 || len(next.Alerts.Unmatched) != 0 {
			t.Error("stale or failed alerts reused")
		}
	}
}

func TestMinimumConsumersOnIdleQueues(t *testing.T) {
	now := time.Now()
	zero, one, two := 0.0, 1.0, 2.0
	q := QueueHealth{QueueTarget: QueueTarget{MinConsumers: 2}, ObservedAt: &now, Consumers: &zero}
	if EvaluateQueue(q, now).State != HealthCritical {
		t.Error("independent consumer failure hidden by missing depth")
	}
	q.Ready, q.Unacked, q.PublishRate, q.ProcessRate = &zero, &zero, &zero, &zero
	for _, tc := range []struct {
		count *float64
		want  HealthState
	}{{&zero, HealthCritical}, {&one, HealthCritical}, {&two, HealthHealthy}, {nil, HealthUnknown}} {
		q.Consumers = tc.count
		if EvaluateQueue(q, now).State != tc.want {
			t.Errorf("unexpected minimum check with %v", tc.count)
		}
	}
	q.Consumers = &zero
	if EvaluateQueue(q, now.Add(3*time.Minute)).State != HealthUnknown {
		t.Error("stale zero treated as current")
	}
	q.MinConsumers = 0
	if EvaluateQueue(q, now).State != HealthHealthy {
		t.Error("changed existing idle queue policy")
	}
}

func TestUnscopedQueueAlertNeedsUniqueOwner(t *testing.T) {
	now := time.Now()
	s := Snapshot{Services: []Service{
		{ID: "Pod/a/events", Namespace: "a", Name: "events"},
		{ID: "Pod/b/events", Namespace: "b", Name: "events"},
	}}
	feed := &AlertFeed{Available: true, ObservedAt: now, Unmatched: []FiringAlert{
		{Name: "Ambiguous", Labels: map[string]string{"queue": "orders"}},
		{Name: "Scoped", Namespace: "a", Labels: map[string]string{"queue": "orders"}},
		{Name: "Wrong broker", Namespace: "b", Labels: map[string]string{"queue": "orders", "job": "other"}},
	}}
	queues := []QueueHealth{
		{QueueTarget: QueueTarget{ServiceID: "Pod/a/events", Job: "broker", Queue: "orders"}},
		{QueueTarget: QueueTarget{ServiceID: "Pod/b/events", Job: "broker", Queue: "orders"}},
	}
	attachAlerts(&s, feed, queues, nil, now)
	if len(s.Alerts.Unmatched) != 2 || len(s.Services[0].Alerts) != 1 || s.Services[0].Alerts[0].Name != "Scoped" || len(s.Services[1].Alerts) != 0 {
		t.Fatalf("ambiguous or foreign alert assigned: %+v", s)
	}
}
