{{- define "clusterview.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "clusterview.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else if contains (include "clusterview.name" .) .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name (include "clusterview.name" .) | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{- define "clusterview.selectorLabels" -}}
app.kubernetes.io/name: {{ include "clusterview.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "clusterview.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "clusterview.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "clusterview.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "clusterview.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Stops the install when the dashboard would be on the network with no
sign-in: anyone who found it could read every pod's logs, and act if actions
are on. kubectl port-forward needs no sign-in, since only people with cluster
access can use it.
*/}}
{{- define "clusterview.checkAuth" -}}
{{- if and (eq .Values.auth.mode "none") (not .Values.auth.allowNoAuthWhenExposed) }}
{{- $exposed := "" }}
{{- if .Values.ingress.enabled }}{{ $exposed = "an ingress" }}{{ end }}
{{- if has .Values.service.type (list "LoadBalancer" "NodePort") }}{{ $exposed = printf "a %s Service" .Values.service.type }}{{ end }}
{{- with $exposed }}
{{- fail (printf "auth.mode is none, but %s puts the dashboard on the network, where anyone who finds it could read every pod's logs. Pick a sign-in (auth.mode=password, oidc or proxy), or set auth.allowNoAuthWhenExposed=true if a VPN, IP allowlist or ingress login already keeps strangers out." .) }}
{{- end }}
{{- end }}
{{- end }}

{{/*
The base path as the binary uses it: "/clusterview", or "" at the root.
*/}}
{{- define "clusterview.basePath" -}}
{{- with trimAll "/" .Values.basePath }}/{{ . }}{{ end }}
{{- end }}

{{/*
The namespaces actions may touch: actions.namespaces, else the watched ones.
*/}}
{{- define "clusterview.actionNamespaces" -}}
{{- join "," (.Values.actions.namespaces | default .Values.scope.namespaces) }}
{{- end }}

{{/*
Stops the install when actions would reach too far. Kubernetes can't limit
what a patch or a new Job contains, so the rights actions need are only ever
granted in listed namespaces, never in the system ones, and with
admission-policy.yaml holding each request to what the action needs.
*/}}
{{- define "clusterview.checkActions" -}}
{{- if .Values.actions.enabled }}
{{- $namespaces := .Values.actions.namespaces | default .Values.scope.namespaces }}
{{- if empty $namespaces }}
{{- fail "actions.enabled needs actions.namespaces: the namespaces whose workloads people may restart and scale. clusterview never gets these rights cluster-wide." }}
{{- end }}
{{- range $namespaces }}
{{- if has . (list "kube-system" "kube-public" "kube-node-lease") }}
{{- fail (printf "actions.namespaces can't include %s: a Job started there could take over the cluster. Restart system components with kubectl." .) }}
{{- end }}
{{- end }}
{{- if and .Values.actions.admissionPolicy (not (semverCompare ">=1.30-0" .Capabilities.KubeVersion.Version)) }}
{{- fail "actions.admissionPolicy needs Kubernetes 1.30 or later (ValidatingAdmissionPolicy). Upgrade the cluster, or set actions.admissionPolicy=false to accept that anyone holding clusterview's service account token could change workloads in the action namespaces however they like." }}
{{- end }}
{{- end }}
{{- end }}

{{- define "clusterview.checkMonitoring" -}}
{{- if ge (float64 .Values.monitoring.resources.warningPercent) (float64 .Values.monitoring.resources.criticalPercent) }}
{{- fail "monitoring.resources.warningPercent must be below criticalPercent" }}
{{- end }}
{{- if and (not .Values.monitoring.prometheusURL) .Values.monitoring.rabbitmq }}
{{- fail "monitoring.rabbitmq requires monitoring.prometheusURL" }}
{{- end }}
{{- if and .Values.monitoring.firingAlerts (not (or .Values.monitoring.prometheusURL .Values.monitoring.alertmanagerURL)) }}
{{- fail "monitoring.firingAlerts requires a Prometheus or Alertmanager URL" }}
{{- end }}
{{- if and .Values.monitoring.alertmanagerURL (not .Values.monitoring.firingAlerts) }}
{{- fail "monitoring.alertmanagerURL requires monitoring.firingAlerts" }}
{{- end }}
{{- if and .Values.monitoring.alertmanagerExistingSecret (not .Values.monitoring.alertmanagerURL) }}
{{- fail "monitoring.alertmanagerExistingSecret requires monitoring.alertmanagerURL" }}
{{- end }}
{{- range .Values.monitoring.rabbitmq }}
{{- if and .allowNoConsumers (gt (int64 .minConsumers) (int64 0)) }}
{{- fail "RabbitMQ minConsumers cannot be positive with allowNoConsumers" }}
{{- end }}
{{- $warning := .warningMessages | default 1000 | int64 }}
{{- $critical := .criticalMessages | default 10000 | int64 }}
{{- if ge $warning $critical }}
{{- fail "RabbitMQ warningMessages must be below criticalMessages" }}
{{- end }}
{{- end }}
{{- end }}
