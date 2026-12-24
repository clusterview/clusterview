package api

import (
	"encoding/json"
	"errors"
	"net/url"
	"strings"

	"k8s.io/apimachinery/pkg/util/validation"
)

// Navigation is display-only metadata, never a source of Kubernetes credentials
// or authorization. Peers are ordinary browser links to separate installations.
type Navigation struct {
	Account          string            `json:"account,omitempty"`
	Cluster          string            `json:"cluster,omitempty"`
	DefaultNamespace string            `json:"defaultNamespace,omitempty"`
	Environments     map[string]string `json:"environments,omitempty"`
	Clusters         []ClusterLink     `json:"clusters,omitempty"`
}

// ClusterLink is a dashboard in the account switcher.
type ClusterLink struct {
	Account string `json:"account"`
	Name    string `json:"name"`
	URL     string `json:"url"`
}

// ParseNavigation validates the optional CLUSTERVIEW_NAVIGATION JSON.
func ParseNavigation(raw string) (*Navigation, error) {
	if raw == "" {
		return nil, nil
	}
	var n Navigation
	if err := json.Unmarshal([]byte(raw), &n); err != nil {
		return nil, errors.New("CLUSTERVIEW_NAVIGATION must be a navigation JSON object")
	}
	for key, label := range n.Environments {
		// A trailing wildcard selects namespaces by prefix, e.g. pr-*.
		sample := key
		if prefix, ok := strings.CutSuffix(key, "*"); ok {
			sample = prefix + "x"
		}
		if key == "*" || len(validation.IsDNS1123Label(sample)) != 0 || strings.TrimSpace(label) == "" {
			return nil, errors.New("navigation environments require a namespace or prefix ending in * and a non-empty label")
		}
	}
	if ns := n.DefaultNamespace; ns != "" && len(validation.IsDNS1123Label(ns)) != 0 && n.Environments[ns] == "" {
		return nil, errors.New("navigation defaultNamespace must be a namespace or configured environment selector")
	}
	for _, peer := range n.Clusters {
		u, err := url.Parse(peer.URL)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.TrimSpace(peer.Name) == "" {
			return nil, errors.New("navigation clusters require a name and an absolute HTTPS URL without credentials, query or fragment")
		}
	}
	return &n, nil
}

// SetNavigation configures the menu before serving requests.
func (s *Server) SetNavigation(n *Navigation) { s.navigation = n }
