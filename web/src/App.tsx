import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, LayoutGrid, List, Monitor, Moon, MessageSquareText, PanelLeft, Search, Server, Sun, Undo2 } from "lucide-react";
import {
  getActionsConfig,
  getAI,
  getCluster,
  getMe,
  getSnapshot,
  getVersion,
  type ActionsConfig,
  type AIInfo,
  type ClusterInfo,
  type Me,
  type VersionInfo,
} from "./api";
import { useLive } from "./useLive";
import { useTheme } from "./useTheme";
import { useEnvironments } from "./useEnvironments";
import { scopeName } from "./environments";
import { EnvironmentMenu } from "./components/EnvironmentMenu";
import { ServiceMap } from "./map/ServiceMap";
import { needsAttention } from "./health";
import { ListView } from "./views/ListView";
import { NodesView } from "./views/NodesView";
import { ServiceDrawer } from "./drawer/ServiceDrawer";
import { SearchPalette } from "./components/SearchPalette";
import { AssistantPanel } from "./assistant/AssistantPanel";
import "./shell.css";

type View = "map" | "list" | "nodes";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export function App() {
  const params = new URLSearchParams(window.location.search);
  const [cluster, setCluster] = useState<ClusterInfo | null>(null);
  const [version, setVersion] = useState<VersionInfo | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [actions, setActions] = useState<ActionsConfig | null>(null);
  const [ai, setAI] = useState<AIInfo | null>(null);
  const [view, setView] = useState<View>(() =>
    ["list", "nodes"].includes(params.get("view") ?? "") ? (params.get("view") as View) : "map",
  );
  const [listFilter, setListFilter] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const listViewport = useRef<HTMLDivElement>(null);
  // ?select=<service id> opens a service; handy for links and screenshots.
  const [selected, setSelected] = useState<string | null>(() => params.get("select"));
  const [showSystem, setShowSystem] = useState(false);
  const [searching, setSearching] = useState(false);
  const [chatOpen, setChatOpen] = useState(params.get("assistant") === "open");
  const assistantToggle = useRef<HTMLButtonElement>(null);
  const closeAssistant = () => {
    setChatOpen(false);
    assistantToggle.current?.focus();
  };
  const { data: source, live } = useLive(getSnapshot);
  const { config, namespaces, scope, dependencies, choose, filtered } = useEnvironments(cluster, source);
  const snapshot = view === "nodes" ? source : filtered?.snapshot;
  const [menu, setMenu] = useState(() => window.innerWidth > 1000);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenu = () => {
    setMenu(false);
    menuButton.current?.focus();
  };
  const changeScope = (next: string, include = dependencies) => {
    choose(next, include);
    setSelected(null);
    setListFilter("");
    setAttentionOnly(false);
    listViewport.current?.scrollTo(0, 0);
    if (window.innerWidth <= 1000) closeMenu();
  };
  const { theme, next: nextTheme } = useTheme();
  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;

  useEffect(() => {
    getCluster().then(setCluster, (e: unknown) => setCluster({ connected: false, error: String(e) }));
    getVersion().then(setVersion, () => undefined);
    getMe().then(setMe, () => undefined);
    getActionsConfig().then(setActions, () => undefined);
    getAI().then(setAI, () => undefined);
  }, []);

  // ⌘K / Ctrl+K, or "/" when not typing, opens search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const trouble = useMemo(() => snapshot?.services.filter(needsAttention) ?? [], [snapshot]);
  const selectedService = snapshot?.services.find((s) => s.id === selected) ?? null;

  const openAttentionList = () => {
    if (view === "nodes") choose("");
    setSelected(null);
    setChatOpen(false);
    setListFilter("");
    setAttentionOnly(true);
    setView("list");
    listViewport.current?.scrollTo(0, 0);
  };

  const switchView = (next: View) => {
    if (view === "list" && next !== "list") {
      setListFilter("");
      setAttentionOnly(false);
    }
    setView(next);
  };

  // Picking a service from search or the nodes view shows it where it lives.
  const goTo = (id: string) => {
    if (view === "nodes" && !filtered?.snapshot.services.some(s => s.id === id)) {
      choose(source?.services.find(s => s.id === id)?.namespace ?? "");
    }
    setListFilter("");
    setAttentionOnly(false);
    setSelected(id);
    if (view === "nodes") setView("map");
  };

  return (
    <div className="cv-app">
      <header className="cv-top">
        <div className="cv-brand">
          {cluster && view !== "nodes" && (
            <button ref={menuButton} className="cv-icon-btn" aria-label="Clusters and environments" title="Clusters and environments"
              aria-expanded={menu} aria-controls="cv-environments" onClick={() => setMenu(!menu)}>
              <PanelLeft size={17} />
            </button>
          )}
          <span className="cv-logo" aria-hidden />
          <strong>clusterview</strong>
          {cluster?.connected && (
            <span className="cv-cluster">
              {config?.account && `${config.account} / `}{config?.cluster || cluster.context || "in-cluster"} <span className="cv-cluster-version">Kubernetes {cluster.serverVersion}</span>
            </span>
          )}
        </div>

        <div className="cv-top-center">
          {!!snapshot?.services.length && (
            <button
              className={`cv-health ${trouble.length ? "is-bad" : "is-ok"}`}
              onClick={openAttentionList}
              disabled={!trouble.length}
            >
              {trouble.length ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
              {trouble.length
                ? `${trouble.length} service${trouble.length === 1 ? " needs" : "s need"} attention`
                : `All ${snapshot.summary.services} services healthy`}
            </button>
          )}
          {snapshot && (
            <button aria-label="Find a service" className="cv-search-btn" onClick={() => setSearching(true)}>
              <Search size={14} />
              <span>Find a service</span>
              <kbd>{isMac ? "⌘K" : "Ctrl K"}</kbd>
            </button>
          )}
        </div>

        <div className="cv-top-right">
          <nav className="cv-seg" aria-label="View">
            {(
              [
                ["map", LayoutGrid, "Map"],
                ["list", List, "List"],
                ["nodes", Server, "Nodes"],
              ] as const
            ).map(([v, Icon, label]) => (
              <button key={v} aria-pressed={view === v} onClick={() => switchView(v)}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </nav>
          <button
            ref={assistantToggle}
            className="cv-btn is-secondary is-sm cv-assistant-toggle"
            aria-expanded={chatOpen}
            aria-controls="cluster-assistant"
            onClick={() => setChatOpen(!chatOpen)}
          >
            <MessageSquareText size={14} /> Assistant
          </button>
          <span className={`cv-live${live ? " is-on" : ""}`} title={live ? "Updating live" : "Reconnecting"}>
            <span className="cv-live-dot" /> {live ? "Live" : "Offline"}
          </span>
          <button className="cv-icon-btn" onClick={nextTheme} title={`Theme: ${theme}`} aria-label={`Theme: ${theme}`}>
            <ThemeIcon size={16} />
          </button>
          {me && me.mode !== "none" && (
            <span className="cv-user" title={`${me.name}, ${me.role === "operator" ? "can act" : "view only"}`}>
              {initials(me.name)}
            </span>
          )}
          {(me?.mode === "oidc" || me?.mode === "password") && (
            <a className="cv-signout" href="auth/logout">
              Sign out
            </a>
          )}
          <span className="cv-version">{version?.version}</span>
        </div>
      </header>

      <div className="cv-workspace">
        {cluster && menu && view !== "nodes" && <>
          <button className="cv-env-backdrop" aria-label="Dismiss environments" onClick={closeMenu} />
          <EnvironmentMenu cluster={cluster} namespaces={namespaces} scope={scope} onPick={changeScope} onClose={closeMenu} />
        </>}
        <div className="cv-env-space">
          {cluster && source && view !== "nodes" && (
            <div className="cv-env-bar">
              <button className="cv-env-title" aria-expanded={menu} onClick={() => setMenu(!menu)} title={scopeName(scope, config)}>
                {!menu && <PanelLeft size={15} />}<strong>{scopeName(scope, config)}</strong>
              </button>
              {scope && <>
                <button className="cv-env-reset" onClick={() => changeScope(scope !== "*" && config?.environments ? "*" : "")}>
                  <Undo2 size={14} />{scope === "*" ? "All namespaces" : "Show all"}
                </button>
                <label className="cv-check">
                  <input type="checkbox" checked={dependencies} onChange={e => changeScope(scope, e.target.checked)} />
                  Outside dependencies
                </label>
              </>}
            </div>
          )}
          <main className="cv-main">
            {cluster && !cluster.connected ? (
              <div className="cv-empty">
                <p className="cv-empty-title">Can't reach the cluster</p>
                <p className="cv-mono cv-empty-detail">{cluster.error}</p>
              </div>
            ) : !cluster || !snapshot ? (
              <div className="cv-empty">
                <p className="cv-empty-title">Reading the cluster…</p>
              </div>
            ) : scope && view !== "nodes" && !snapshot.services.length ? (
              <div className="cv-empty" role="status">
                <p className="cv-empty-title">No services in this selection</p>
                <button className="cv-btn is-secondary" onClick={() => changeScope("")}>Show all namespaces</button>
              </div>
            ) : (
              <>
                {view === "map" && (
                  <ServiceMap
                    snapshot={snapshot}
                    showSystem={!!scope || showSystem}
                    config={config}
                    outside={filtered?.outside}
                    scope={scope}
                    onNamespace={changeScope}
                    selectedId={selectedService?.id ?? null}
                    detailsOpen={!chatOpen}
                    onSelect={setSelected}
                  />
                )}
                {view === "list" && (
                  <ListView
                    ref={listViewport}
                    snapshot={snapshot}
                    scoped={!!scope}
                    outside={filtered?.outside}
                    filter={listFilter}
                    onFilter={setListFilter}
                    attentionOnly={attentionOnly}
                    onAttentionOnly={setAttentionOnly}
                    showSystem={showSystem}
                    onShowSystem={setShowSystem}
                    selectedId={selected}
                    onSelect={setSelected}
                  />
                )}
                {view === "nodes" && <NodesView snapshot={snapshot} onSelect={goTo} />}
                {view === "map" && !scope && (
                  <label className="cv-system-toggle">
                    <input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} />
                    Show cluster services
                  </label>
                )}
                {selectedService && !chatOpen && view !== "nodes" && (
                  <ServiceDrawer
                    key={selectedService.id}
                    service={selectedService}
                    snapshot={snapshot}
                    me={me}
                    actions={actions}
                    ai={ai}
                    onClose={() => setSelected(null)}
                    onSelect={setSelected}
                  />
                )}
              </>
            )}
          </main>
        </div>
        <AssistantPanel
          open={chatOpen}
          ai={ai}
          selected={selectedService}
          onClose={closeAssistant}
          onInspect={() => {
            setChatOpen(false);
            if (view === "nodes") setView("map");
          }}
          onClearSelection={() => setSelected(null)}
        />
      </div>

      {searching && snapshot && <SearchPalette snapshot={snapshot} onPick={goTo} onClose={() => setSearching(false)} />}
    </div>
  );
}

function initials(name: string) {
  const base = name.split("@")[0];
  const parts = base.split(/[.\-_ ]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}
