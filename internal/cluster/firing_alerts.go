package cluster

import (
	"strings"
	"time"
)

// FiringAlert is display-only. Keep external alerts separate from Problems
// so the webhook monitor cannot send them back to their source.
type FiringAlert struct {
	Name        string            `json:"name"`
	Namespace   string            `json:"namespace,omitempty"`
	Severity    string            `json:"severity,omitempty"`
	Summary     string            `json:"summary,omitempty"`
	Description string            `json:"description,omitempty"`
	Since       *time.Time        `json:"since,omitempty"`
	Resource    string            `json:"resource,omitempty"`
	Labels      map[string]string `json:"-"`
}

// AlertFeed holds alerts without a unique service match after enrichment.
type AlertFeed struct {
	Source     string        `json:"source"`
	Available  bool          `json:"available"`
	ObservedAt time.Time     `json:"-"`
	Unmatched  []FiringAlert `json:"unmatched,omitempty"`
}

type alertKey struct{ namespace, kind, name string }

func attachAlerts(s *Snapshot, feed *AlertFeed, queues []QueueHealth, work map[string]*Workload, now time.Time) {
	if feed == nil {
		return
	}
	s.Alerts = &AlertFeed{Source: feed.Source, Available: feed.Available && freshHealth(feed.ObservedAt, now)}
	if !s.Alerts.Available {
		return
	}
	// A Service address may select multiple workloads. Never guess a winner.
	index := map[alertKey]*Service{}
	for i := range s.Services {
		svc := &s.Services[i]
		add := func(kind, name string) {
			k := alertKey{svc.Namespace, kind, name}
			if other, found := index[k]; found && other != svc {
				index[k] = nil
			} else {
				index[k] = svc
			}
		}
		add("clusterview_service_id", svc.ID)
		add("service", svc.Name)
		for _, addr := range svc.Addresses {
			add("service", addr.Name)
		}
		for _, id := range svc.Workloads {
			if w := work[id]; w != nil {
				add(strings.ToLower(string(w.Kind)), w.Name)
				add("workload", w.Name)
				for _, p := range w.Pods {
					add("pod", p.Name)
				}
			}
		}
	}
	for _, a := range feed.Unmatched {
		l := a.Labels
		a.Labels = nil
		var svc *Service
		for _, key := range []string{"clusterview_service_id", "queue", "pod", "deployment", "statefulset", "daemonset", "replicaset", "cronjob", "job_name", "workload", "service", "node", "instance"} {
			name := l[key]
			if name == "" {
				continue
			}
			a.Resource = key + "/" + name
			if key == "job_name" {
				key = "job"
			}
			if key == "queue" {
				svc = queueOwner(index, queues, a.Namespace, l)
				if svc != nil {
					a.Namespace = svc.Namespace
				}
			} else {
				svc = index[alertKey{a.Namespace, key, name}]
			}
			break
		}
		if svc == nil {
			s.Alerts.Unmatched = append(s.Alerts.Unmatched, a)
		} else {
			svc.Alerts = append(svc.Alerts, a)
		}
	}
}

func queueOwner(index map[alertKey]*Service, queues []QueueHealth, ns string, labels map[string]string) *Service {
	var owner *Service
	for _, q := range queues {
		if labels["queue"] != q.Queue || (labels["vhost"] != "" && labels["vhost"] != q.VHost) || (labels["job"] != "" && labels["job"] != q.Job) {
			continue
		}
		// Unscoped feeds may contain rules aggregated by queue alone.
		// Only use a unique configured target across the entire watched cluster.
		parts := strings.Split(q.ServiceID, "/")
		if len(parts) < 3 {
			continue
		}
		targetNS := parts[len(parts)-2]
		if ns != "" && ns != targetNS {
			continue
		}
		candidate := index[alertKey{targetNS, "clusterview_service_id", q.ServiceID}]

		conflict := false
		for k, v := range q.BrokerLabels {
			if got, ok := labels[k]; ok && got != v {
				conflict = true
				break
			}
		}
		if conflict {
			continue
		}
		if candidate == nil || (owner != nil && candidate != owner) {
			return nil
		}
		owner = candidate
	}
	return owner
}
