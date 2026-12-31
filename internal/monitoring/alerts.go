package monitoring

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/clusterview/clusterview/internal/cluster"
)

// Read one source per refresh. Combining Prometheus and Alertmanager would
// duplicate incidents and ignore silences applied downstream.
func (c *Client) readAlerts(ctx context.Context) *cluster.AlertFeed {
	feed := &cluster.AlertFeed{Source: "Prometheus"}
	endpoint, token := c.cfg.PrometheusURL+"/api/v1/alerts", c.token
	am := c.cfg.AlertmanagerURL != ""
	if am {
		feed.Source = "Alertmanager"
		endpoint, token = c.cfg.AlertmanagerURL+"/api/v2/alerts?active=true&silenced=false&inhibited=false&unprocessed=false", c.cfg.AlertmanagerToken
	}
	body, err := c.get(ctx, endpoint, token)
	if err != nil {
		return feed
	}
	type alert struct {
		Labels      map[string]string
		Annotations map[string]string
		State       string
		ActiveAt    *time.Time
		StartsAt    *time.Time
		EndsAt      *time.Time
		Status      struct{ State string }
	}
	var rows []alert
	if am {
		if json.Unmarshal(body, &rows) != nil || rows == nil {
			return feed
		}
	} else {
		var res struct {
			Status   string
			Warnings []string
			Data     struct{ Alerts []alert }
		}
		if json.Unmarshal(body, &res) != nil || res.Status != "success" || len(res.Warnings) > 0 || res.Data.Alerts == nil {
			return feed
		}
		rows = res.Data.Alerts
	}
	now := time.Now().UTC()
	for _, r := range rows {
		if am {
			if r.Status.State != "active" || (r.EndsAt != nil && !r.EndsAt.After(now)) {
				continue
			}
		} else if r.State != "firing" {
			continue
		}
		l := r.Labels
		if l["alertname"] == "" || !c.inScope(l) {
			continue
		}
		start := r.ActiveAt
		if am {
			start = r.StartsAt
		}
		feed.Unmatched = append(feed.Unmatched, cluster.FiringAlert{
			Name: l["alertname"], Namespace: l["namespace"], Severity: strings.ToLower(l["severity"]),
			Summary: r.Annotations["summary"], Description: r.Annotations["description"], Since: start, Labels: l,
		})
	}
	feed.Available = true
	feed.ObservedAt = now
	return feed
}

// Alert endpoints can return data outside the watched namespaces. Require
// every scope label locally, even when the API is behind a filtering proxy.
func (c *Client) inScope(labels map[string]string) bool {
	if len(c.namespaces) > 0 && !slices.Contains(c.namespaces, labels["namespace"]) {
		return false
	}
	for k, want := range c.cfg.MatchLabels {
		if got, ok := labels[k]; !ok || got != want {
			return false
		}
	}
	return true
}
