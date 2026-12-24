import { ArrowUpRight, Boxes, Check, Cloud, Layers, Minus, Plus, X } from "lucide-react";
import type { ClusterInfo } from "../api";
import { environmentChoices, matchesNamespace, namespaceColor, scopeName, toggleNamespace } from "../environments";
import "./environments.css";

interface Props {
  cluster: ClusterInfo;
  namespaces: string[];
  scope: string;
  onPick: (scope: string) => void;
  onClose: () => void;
}

export function EnvironmentMenu({ cluster, namespaces, scope, onPick, onClose }: Props) {
  const config = cluster.navigation;
  const choices = environmentChoices(namespaces, config);
  const rest = namespaces.filter(ns => !choices.includes(ns));
  const peers = config?.clusters ?? [];
  const account = config?.account ?? "";
  const accounts = new Set([account, ...peers.map(p => p.account ?? account)]);
  const patterns = scope === "*" ? Object.keys(config?.environments ?? {}) : scope.split(",");
  const row = (ns: string) => {
    const exact = ns && !ns.endsWith("*");
    const active = scope === ns;
    const member = !!exact && patterns.some(p => matchesNamespace(ns, p));
    const name = scopeName(ns, config);
    return (
      <div className="cv-env-row" key={ns}>
        <button className="cv-env-pick" aria-current={active} data-member={member} title={exact ? ns : name} onClick={() => onPick(ns)}>
          {exact ? <span className="cv-env-dot" data-color={namespaceColor(ns)} /> : <Layers size={14} />}
          <span>{name}</span>
          {active && <Check size={15} />}
        </button>
        {exact && !active && (
          <button className="cv-env-add" aria-label={`${member ? "Remove" : "Add"} ${ns} ${member ? "from" : "to"} selection`}
            onClick={() => onPick(toggleNamespace(scope, ns, namespaces, config))}>
            {member ? <Minus size={14} /> : <Plus size={14} />}
          </button>
        )}
      </div>
    );
  };
  return (
    <nav id="cv-environments" className="cv-env-menu" aria-label="Clusters and environments" onKeyDown={e => {
      if (e.key === "Escape") onClose();
    }}>
      <div className="cv-env-heading">Clusters<button className="cv-icon-btn" aria-label="Close environment menu" onClick={onClose}><X size={16} /></button></div>
      {[...accounts].map(group => (
        <section key={group}>
          {group && <h3><Cloud size={15} />{group}</h3>}
          {group === account && <>
            <div className="cv-env-current"><Boxes size={16} />{config?.cluster || cluster.context || "in-cluster"}</div>
            <div className="cv-env-branch">
              {choices.map(row)}
              {!choices.length && row("")}
              {!choices.length && rest.map(row)}
              {choices.length > 0 && <details open={!scope || rest.some(ns => scope.split(",").includes(ns))}>
              <summary>Namespaces</summary>
                {row("")}
                {rest.map(row)}
              </details>}
            </div>
          </>}
          {peers.filter(p => (p.account ?? account) === group).map(p => (
            <a key={p.url} href={p.url} rel="noreferrer"><Boxes size={16} />{p.name}<ArrowUpRight size={14} /></a>
          ))}
        </section>
      ))}
    </nav>
  );
}
