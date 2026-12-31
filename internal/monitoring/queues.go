package monitoring

import (
	"slices"
	"strings"

	"github.com/clusterview/clusterview/internal/cluster"
)

// A discovery target costs the same number of requests as a single queue.
// Keep results separate by queue, even when only some metric families exist.
func (c *Client) queueTasks(target cluster.QueueTarget, explicit map[string]bool, data *cluster.TelemetryData) []task {
	parts := strings.Split(target.ServiceID, "/")
	labels := map[string]string{"namespace": parts[len(parts)-2], "job": target.Job, "vhost": target.VHost}
	for k, v := range target.BrokerLabels {
		labels[k] = v
	}
	type flow struct {
		cluster.QueueHealth
		delivered, get *float64
	}
	queues := map[string]*flow{}
	aggregate := "sum by (queue) "
	if !target.Discover {
		labels["queue"] = target.Queue
		aggregate = "sum "
		queues[target.Queue] = &flow{QueueHealth: cluster.QueueHealth{QueueTarget: target}}
	}
	prefix := "rabbitmq_detailed_queue_"
	if target.MetricFamily == "per-object" {
		prefix = "rabbitmq_queue_"
	}
	var tasks []task
	add := func(metric string, rate bool, set func(*flow, *float64)) {
		sel := c.selector(prefix+metric, labels, false)
		expr := fresh(sel)
		if rate {
			expr = freshRate(sel)
		}
		tasks = append(tasks, task{aggregate + expr, func(rows []vectorValue) {
			if !target.Discover && len(rows) != 1 {
				return
			}
			for _, row := range rows {
				name := target.Queue
				if target.Discover {
					name = row.labels["queue"]
					if name == "" {
						continue
					}
					if len(queues) > 100 {
						return
					}
				}
				q := queues[name]
				if q == nil {
					q = &flow{QueueHealth: cluster.QueueHealth{QueueTarget: target}}
					q.Queue = name
					queues[name] = q
				}
				set(q, &row.sample.Value)
				if q.ObservedAt == nil || row.sample.Time.Before(*q.ObservedAt) {
					q.ObservedAt = &row.sample.Time
				}
			}
		}})
	}
	add("messages_ready", false, func(q *flow, v *float64) { q.Ready = v })
	add("messages_unacked", false, func(q *flow, v *float64) { q.Unacked = v })
	add("consumers", false, func(q *flow, v *float64) { q.Consumers = v })
	add("exchange_messages_published_total", true, func(q *flow, v *float64) { q.PublishRate = v })
	if target.AckMode == "auto" {
		add("messages_delivered_total", true, func(q *flow, v *float64) { q.delivered = v })
		add("get_total", true, func(q *flow, v *float64) { q.get = v })
	} else {
		add("messages_acked_total", true, func(q *flow, v *float64) { q.ProcessRate = v })
	}
	return append(tasks, task{apply: func([]vectorValue) {
		if len(queues) == 0 || len(queues) > 100 {
			data.Queues = append(data.Queues, cluster.QueueHealth{QueueTarget: target, DiscoveryLimited: len(queues) > 100})
			return
		}
		names := make([]string, 0, len(queues))
		for name := range queues {
			names = append(names, name)
		}
		slices.Sort(names)
		for _, name := range names {
			q := queues[name]
			if target.Discover && explicit[target.ServiceID+cluster.QueueCheckKey(q.QueueTarget)] {
				continue
			}
			if q.delivered != nil && q.get != nil {
				v := *q.delivered + *q.get
				q.ProcessRate = &v
			}
			data.Queues = append(data.Queues, q.QueueHealth)
		}
	}})
}
