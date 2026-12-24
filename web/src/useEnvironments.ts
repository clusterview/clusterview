import { useMemo, useState } from "react";
import type { ClusterInfo, Snapshot } from "./api";
import { filterSnapshot, initialScope } from "./environments";

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function useEnvironments(cluster: ClusterInfo | null, source: Snapshot | null) {
  const config = cluster?.navigation;
  const key = "clusterview.scope." + JSON.stringify([location.pathname, cluster?.context, config?.account, config?.cluster]);
  const initial = useMemo(() => {
    const query = new URLSearchParams(location.search);
    return {
      scope: initialScope(query, read(key), config),
      dependencies: (query.get("dependencies") ?? read(key + ".dependencies")) !== "0",
    };
  }, [key, config]);
  const [choice, setChoice] = useState<typeof initial>();
  const { scope, dependencies } = choice ?? initial;
  const namespaces = useMemo(() => [...new Set(source?.services.map(s => s.namespace))].sort(), [source]);
  const filtered = useMemo(() => source && filterSnapshot(source, scope, dependencies, config),
    [source, scope, dependencies, config]);

  function choose(next: string, include = dependencies) {
    setChoice({ scope: next, dependencies: include });
    const url = new URL(location.href);
    url.searchParams.delete("select");
    url.searchParams.set("namespace", next);
    url.searchParams.set("dependencies", include ? "1" : "0");
    history.replaceState(history.state, "", url);
    try {
      localStorage.setItem(key, next);
      localStorage.setItem(key + ".dependencies", include ? "1" : "0");
    } catch { /* The URL still retains the selection. */ }
  }
  return { config, namespaces, scope, dependencies, choose, filtered };
}
