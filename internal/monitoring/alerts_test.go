package monitoring

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/clusterview/clusterview/internal/cluster"
)

func TestFiringAlertsScopeAndPrivacy(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/prom/api/v1/alerts" || r.Header.Get("Authorization") != "Bearer test" {
			t.Error("wrong endpoint or credential")
		}
		_, _ = fmt.Fprint(w, `{"status":"success","data":{"alerts":[
     {"state":"firing","labels":{"alertname":"Lag","namespace":"store","cluster":"a","severity":"CRITICAL","pod":"api","private":"hidden"},"annotations":{"summary":"Slow","description":"Pending work","secret":"hidden"},"activeAt":"2026-10-12T12:00:00Z"},
     {"state":"pending","labels":{"alertname":"Pending","namespace":"store","cluster":"a"}},
     {"state":"firing","labels":{"alertname":"Other","namespace":"other","cluster":"a"}},
     {"state":"firing","labels":{"alertname":"Global","cluster":"a"}},
     {"state":"firing","labels":{"alertname":"Remote","namespace":"store","cluster":"b"}},
     {"state":"firing","labels":{"alertname":"Missing","namespace":"store"}}
   ]}}`)
	}))
	defer srv.Close()
	cfg := Config{PrometheusURL: srv.URL + "/prom", FiringAlerts: true, MatchLabels: map[string]string{"cluster": "a"}}
	c, err := New(cfg, "test", []string{"store"})
	if err != nil {
		t.Fatal(err)
	}
	feed := c.readAlerts(context.Background())
	if !feed.Available || len(feed.Unmatched) != 1 {
		t.Fatalf("wrong scope: %+v", feed)
	}
	a := feed.Unmatched[0]
	if a.Severity != "critical" || a.Name != "Lag" || a.Since == nil || a.Description != "Pending work" || a.Summary != "Slow" {
		t.Fatalf("missing alert details: %+v", a)
	}
	raw, err := json.Marshal(feed)
	if err != nil || strings.Contains(string(raw), "hidden") {
		t.Fatal("raw labels or annotations exposed")
	}
}

func TestAlertmanagerOnlyAndFailure(t *testing.T) {
	for _, body := range []string{`[{"labels":{"alertname":"HighLatency"},"status":{"state":"active"},"startsAt":"2026-01-01T00:00:00Z"},{"labels":{"alertname":"Silenced"},"status":{"state":"suppressed"}},{"labels":{"alertname":"Old"},"status":{"state":"active"},"endsAt":"2020-01-01T00:00:00Z"}]`, `[]`, `null`, `{}`} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/am/api/v2/alerts" || r.Header.Get("Authorization") != "Bearer separate" || r.URL.Query().Get("silenced") != "false" {
				t.Error("wrong request or credential")
			}
			_, _ = fmt.Fprint(w, body)
		}))
		cfg := Config{AlertmanagerURL: srv.URL + "/am/", FiringAlerts: true, AlertmanagerToken: "separate"}
		c, err := New(cfg, "prom-only", nil)
		if err != nil {
			t.Fatal(err)
		}
		feed := c.Read(context.Background()).Alerts
		srv.Close()
		if feed.Source != "Alertmanager" || feed.Available != strings.HasPrefix(body, "[") {
			t.Fatalf("incorrect feed status: %+v", feed)
		}
		if strings.Contains(body, "HighLatency") && (len(feed.Unmatched) != 1 || feed.Unmatched[0].Name != "HighLatency") {
			t.Fatal("suppressed or resolved alert included")
		}
	}
}

func TestQueueDiscoveryPreservesScopeAndOverrides(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		expr := r.URL.Query().Get("query")
		if !strings.Contains(expr, "rabbitmq_queue_") {
			vector(w, "0", nil)
			return
		}
		for _, label := range []string{`job="broker"`, `namespace="shop"`, `service="events"`, `vhost="/"`, `cluster="a"`} {
			if !strings.Contains(expr, label) {
				t.Errorf("missing %s in %s", label, expr)
			}
		}
		if strings.Contains(expr, `queue="batch"`) {
			vector(w, "0", nil)
			return
		}
		if !strings.HasPrefix(expr, "sum by (queue)") || strings.Contains(expr, "queue=") {
			t.Error(expr)
		}
		val := "0"
		if strings.Contains(expr, "_consumers") {
			val = "2"
		}
		now := time.Now().Unix()
		_, _ = fmt.Fprintf(w, `{"status":"success","data":{"resultType":"vector","result":[{"metric":{"queue":"batch"},"value":[%d,"0"]},{"metric":{"queue":"slow"},"value":[%d,"0"]},{"metric":{"queue":"fast"},"value":[%d,"%s"]}]}}`, now, now, now, val)
	}))
	defer srv.Close()
	target := cluster.QueueTarget{ServiceID: "Pod/shop/events", Job: "broker", VHost: "/", BrokerLabels: map[string]string{"service": "events"}, MinConsumers: 1, Discover: true, MetricFamily: "per-object"}
	batch := target
	batch.Discover, batch.Queue, batch.MinConsumers = false, "batch", 0
	c, err := New(Config{PrometheusURL: srv.URL, RabbitMQ: []cluster.QueueTarget{target, batch}, MatchLabels: map[string]string{"cluster": "a"}}, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	data := c.Read(context.Background())
	if data.Alerts != nil || len(data.Queues) != 3 {
		t.Fatalf("unexpected data: %+v", data)
	}
	for _, q := range data.Queues {
		got := cluster.EvaluateQueue(q, time.Now())
		if (q.Queue == "slow" && got.State != cluster.HealthCritical) || (q.Queue != "slow" && got.State != cluster.HealthHealthy) {
			t.Fatalf("incorrect queue policy: %+v", got)
		}
	}
}

func TestInvalidAlertAndDiscoverySettings(t *testing.T) {
	for _, cfg := range []Config{{FiringAlerts: true}, {FiringAlerts: true, AlertmanagerURL: "http://user@host"}, {AlertmanagerURL: "http://host"}, {FiringAlerts: true, AlertmanagerURL: "http://host", AlertmanagerToken: "bad\nheader"}} {
		if _, err := New(cfg, "", nil); err == nil {
			t.Error("accepted invalid monitoring settings")
		}
	}
	for _, q := range []cluster.QueueTarget{{}, {Queue: "a", Discover: true}, {Queue: "a", MinConsumers: -1}, {Discover: true, MinConsumers: 1, AllowNoConsumers: true}, {Queue: "a", MetricFamily: "other"}} {
		q.ServiceID, q.Job, q.VHost = "Pod/test/worker", "broker", "/"
		if _, err := New(Config{PrometheusURL: "http://host", RabbitMQ: []cluster.QueueTarget{q}}, "", nil); err == nil {
			t.Error("accepted invalid queue policy")
		}
	}
}
