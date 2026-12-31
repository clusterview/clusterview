import type { FiringAlert, Service } from "../api";
import { age } from "../format";
import { alertTone } from "../health";
import "./firing-alerts.css";

export interface AlertRow {
  alert: FiringAlert;
  service?: Service;
}

export function FiringAlerts({ rows, onSelect }: { rows: AlertRow[]; onSelect?: (id: string) => void }) {
  return (
    <ul className="cv-firing">
      {rows.map(({ alert, service }, index) => (
        <li key={index} className={`is-${alertTone(alert)}`}>
          <div className="cv-firing-title">
            <strong>{alert.name}</strong>
            <span>{alert.severity || "Unspecified severity"}</span>
            {alert.since && <time dateTime={alert.since} title={new Date(alert.since).toLocaleString()}>Active for {age(alert.since)}</time>}
          </div>
          <div className="cv-firing-target">
            {service && onSelect && <button className="cv-link" onClick={() => onSelect(service.id)}>{service.title}</button>}
            <span className="cv-mono">{[alert.namespace, alert.resource].filter(Boolean).join(" · ") || "Cluster"}</span>
          </div>
          {alert.summary && <p>{alert.summary}</p>}
          {alert.description && alert.description !== alert.summary && <p>{alert.description}</p>}
        </li>
      ))}
    </ul>
  );
}
