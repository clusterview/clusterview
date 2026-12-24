package api

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestNavigation(t *testing.T) {
	if n, err := ParseNavigation(""); n != nil || err != nil {
		t.Fatal("navigation should be optional")
	}
	for _, raw := range []string{
		"{", `{"environments":{"*":"All"}}`, `{"environments":{"bad*key":"Test"}}`,
		`{"defaultNamespace":"missing-*"}`, `{"clusters":[{"name":"Test","url":"javascript:alert(1)"}]}`,
		`{"clusters":[{"name":"Test","url":"https://user:password@example.org/"}]}`,
		`{"clusters":[{"name":"Test","url":"https://example.org/?token=bad"}]}`,
	} {
		if _, err := ParseNavigation(raw); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
	n, err := ParseNavigation(`{"cluster":"Staging","defaultNamespace":"staging","environments":{"pr-*":"Previews"},"clusters":[{"account":"Other","name":"Staging","url":"https://example.org/dashboard/"}]}`)
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{}
	s.SetNavigation(n)
	w := httptest.NewRecorder()
	s.cluster(w, nil)
	var info ClusterInfo
	if err := json.Unmarshal(w.Body.Bytes(), &info); err != nil || info.Navigation == nil || info.Navigation.Environments["pr-*"] != "Previews" || len(info.Navigation.Clusters) != 1 {
		t.Fatalf("missing dashboard choices on disconnected cluster: %s", w.Body)
	}
}
