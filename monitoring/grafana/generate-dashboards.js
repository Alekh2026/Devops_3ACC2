// Generates the Grafana dashboards in ./dashboards from compact definitions.
// Run after editing:  node monitoring/grafana/generate-dashboards.js
const fs = require('fs');
const path = require('path');

const DS = { type: 'prometheus', uid: 'prometheus' };
let nextId = 1;

const target = (expr, legend = '', extra = {}) => ({ datasource: DS, expr, legendFormat: legend, refId: String.fromCharCode(64 + nextId % 26 + 1), ...extra });

function panel(type, title, grid, targets, opts = {}) {
  return {
    id: nextId++, type, title, datasource: DS, gridPos: grid,
    targets: targets.map((t, i) => ({ ...t, refId: String.fromCharCode(65 + i) })),
    fieldConfig: { defaults: { unit: opts.unit || 'short', decimals: opts.decimals, min: opts.min, max: opts.max,
      thresholds: { mode: 'absolute', steps: opts.steps || [{ color: 'green', value: null }] },
      mappings: opts.mappings || [], color: opts.color || { mode: opts.colorMode || 'palette-classic' },
      custom: type === 'timeseries' ? { lineWidth: 2, fillOpacity: 12, showPoints: 'never', spanNulls: true } : {} },
      overrides: [] },
    options: opts.options || {},
    description: opts.description,
  };
}

const row = (title, y) => ({ id: nextId++, type: 'row', title, collapsed: false, gridPos: { h: 1, w: 24, x: 0, y }, panels: [] });

const ts = (title, grid, targets, opts = {}) => panel('timeseries', title, grid, targets, {
  ...opts, options: { legend: { displayMode: 'table', placement: 'right', calcs: ['lastNotNull', 'max'] }, tooltip: { mode: 'multi', sort: 'desc' } } });

const stat = (title, grid, targets, opts = {}) => panel('stat', title, grid, targets, {
  colorMode: 'thresholds', ...opts,
  options: { reduceOptions: { calcs: ['lastNotNull'] }, colorMode: 'background', graphMode: opts.graph ? 'area' : 'none', textMode: 'value_and_name', justifyMode: 'center' } });

const gauge = (title, grid, targets, opts = {}) => panel('gauge', title, grid, targets, {
  unit: 'percent', min: 0, max: 100, colorMode: 'thresholds',
  steps: [{ color: 'green', value: null }, { color: 'orange', value: 75 }, { color: 'red', value: 90 }], ...opts,
  options: { reduceOptions: { calcs: ['lastNotNull'] }, showThresholdMarkers: true } });

const UPDOWN = [{ type: 'value', options: { '0': { text: 'DOWN', color: 'red' }, '1': { text: 'UP', color: 'green' } } }];
const UPSTEPS = [{ color: 'red', value: null }, { color: 'green', value: 1 }];

function dashboard(uid, title, tags, panels, extra = {}) {
  return {
    uid, title, tags, panels, editable: false, schemaVersion: 39, version: 1,
    time: { from: 'now-6h', to: 'now' }, refresh: '30s', timezone: 'browser',
    templating: { list: extra.variables || [] },
    links: [{ title: 'Dashboards', type: 'dashboards', tags: ['devops-lab'], asDropdown: true, includeVars: false }],
    annotations: { list: [{ builtIn: 1, datasource: { type: 'grafana', uid: '-- Grafana --' }, enable: true, hide: true, name: 'Annotations & Alerts', type: 'dashboard' }] },
  };
}

// ----------------------------------------------------------------- overview
nextId = 1;
const overview = dashboard('platform-overview', 'Platform Overview', ['devops-lab'], [
  row('Service availability', 0),
  stat('Application & gateway', { h: 5, w: 12, x: 0, y: 1 },
    [target('probe_success{layer=~"application|gateway"}', '{{service}}')],
    { mappings: UPDOWN, steps: UPSTEPS, description: 'Blackbox HTTP probes of the UI, API health and Ingress routes.' }),
  stat('DevOps tooling', { h: 5, w: 12, x: 12, y: 1 },
    [target('probe_success{layer="tooling"}', '{{service}}')],
    { mappings: UPDOWN, steps: UPSTEPS }),
  row('VM resources', 6),
  gauge('CPU', { h: 6, w: 6, x: 0, y: 7 }, [target('100 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100')]),
  gauge('Memory', { h: 6, w: 6, x: 6, y: 7 }, [target('(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100')]),
  gauge('Root disk', { h: 6, w: 6, x: 12, y: 7 }, [target('(1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}) * 100')]),
  stat('Uptime / containers / firing alerts', { h: 6, w: 6, x: 18, y: 7 }, [
    target('time() - node_boot_time_seconds', 'VM uptime'),
    target('count(container_last_seen{name!=""})', 'Containers'),
    target('count(ALERTS{alertstate="firing"}) or vector(0)', 'Firing alerts'),
  ], { colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'blue' } }),
  row('Trends', 13),
  ts('Response time per service', { h: 8, w: 12, x: 0, y: 14 }, [target('probe_duration_seconds', '{{service}}')], { unit: 's' }),
  ts('Top containers by memory', { h: 8, w: 12, x: 12, y: 14 },
    [target('topk(8, container_memory_working_set_bytes{name!=""})', '{{name}}')], { unit: 'bytes' }),
]);
// "Uptime" panel mixes units: show seconds as duration only for the first series
overview.panels.find((p) => p.title.startsWith('Uptime')).fieldConfig.overrides = [
  { matcher: { id: 'byName', options: 'VM uptime' }, properties: [{ id: 'unit', value: 'dtdurations' }] },
];

// --------------------------------------------------------------------- host
nextId = 1;
const host = dashboard('host-node', 'Host - devops-vm (Node Exporter)', ['devops-lab'], [
  row('Overview', 0),
  gauge('CPU busy', { h: 5, w: 6, x: 0, y: 1 }, [target('100 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100')]),
  gauge('RAM used', { h: 5, w: 6, x: 6, y: 1 }, [target('(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100')]),
  gauge('Swap used', { h: 5, w: 6, x: 12, y: 1 }, [target('(1 - node_memory_SwapFree_bytes / clamp_min(node_memory_SwapTotal_bytes, 1)) * 100')]),
  stat('CPUs / RAM / load 5m', { h: 5, w: 6, x: 18, y: 1 }, [
    target('count(node_cpu_seconds_total{mode="idle"})', 'CPUs'),
    target('node_memory_MemTotal_bytes', 'RAM'),
    target('node_load5', 'Load 5m'),
  ], { colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'blue' }, decimals: 1 }),
  row('CPU & memory', 6),
  ts('CPU by mode', { h: 8, w: 12, x: 0, y: 7 },
    [target('sum by (mode) (rate(node_cpu_seconds_total{mode!="idle"}[5m])) / scalar(count(node_cpu_seconds_total{mode="idle"})) * 100', '{{mode}}')],
    { unit: 'percent', min: 0 }),
  ts('Memory', { h: 8, w: 12, x: 12, y: 7 }, [
    target('node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes', 'Used'),
    target('node_memory_Buffers_bytes + node_memory_Cached_bytes', 'Cache + buffers'),
    target('node_memory_MemAvailable_bytes', 'Available'),
  ], { unit: 'bytes', min: 0 }),
  ts('Load average', { h: 7, w: 12, x: 0, y: 15 }, [
    target('node_load1', '1m'), target('node_load5', '5m'), target('node_load15', '15m'),
  ], { decimals: 2 }),
  ts('Pressure: CPU waiting (PSI)', { h: 7, w: 12, x: 12, y: 15 },
    [target('rate(node_pressure_cpu_waiting_seconds_total[5m]) * 100', 'CPU'),
     target('rate(node_pressure_io_waiting_seconds_total[5m]) * 100', 'IO')], { unit: 'percent' }),
  row('Disk & network', 22),
  ts('Disk space used', { h: 8, w: 8, x: 0, y: 23 },
    [target('(1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"}) * 100', '{{mountpoint}}')],
    { unit: 'percent', min: 0, max: 100 }),
  ts('Disk I/O', { h: 8, w: 8, x: 8, y: 23 }, [
    target('sum by (device) (rate(node_disk_read_bytes_total[5m]))', 'read {{device}}'),
    target('sum by (device) (rate(node_disk_written_bytes_total[5m]))', 'write {{device}}'),
  ], { unit: 'Bps' }),
  ts('Network traffic', { h: 8, w: 8, x: 16, y: 23 }, [
    target('rate(node_network_receive_bytes_total{device!~"lo|veth.*|br-.*|docker.*"}[5m])', 'in {{device}}'),
    target('rate(node_network_transmit_bytes_total{device!~"lo|veth.*|br-.*|docker.*"}[5m])', 'out {{device}}'),
  ], { unit: 'Bps' }),
]);

// --------------------------------------------------------------- containers
nextId = 1;
const containers = dashboard('containers-cadvisor', 'Containers (cAdvisor)', ['devops-lab'], [
  row('Running containers', 0),
  stat('Containers running', { h: 4, w: 6, x: 0, y: 1 }, [target('count(container_last_seen{name=~"$container"})')],
    { colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'blue' } }),
  stat('Total CPU (cores)', { h: 4, w: 6, x: 6, y: 1 }, [target('sum(rate(container_cpu_usage_seconds_total{name=~"$container"}[5m]))')],
    { decimals: 2, colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'purple' } }),
  stat('Total memory', { h: 4, w: 6, x: 12, y: 1 }, [target('sum(container_memory_working_set_bytes{name=~"$container"})')],
    { unit: 'bytes', colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'orange' } }),
  stat('Network in (all)', { h: 4, w: 6, x: 18, y: 1 }, [target('sum(rate(container_network_receive_bytes_total{name=~"$container"}[5m]))')],
    { unit: 'Bps', colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'green' } }),
  row('Resource usage per container', 5),
  ts('CPU (cores)', { h: 9, w: 12, x: 0, y: 6 },
    [target('sum by (name) (rate(container_cpu_usage_seconds_total{name=~"$container"}[5m]))', '{{name}}')], { decimals: 2, min: 0 }),
  ts('Memory working set', { h: 9, w: 12, x: 12, y: 6 },
    [target('container_memory_working_set_bytes{name=~"$container"}', '{{name}}')], { unit: 'bytes', min: 0 }),
  ts('Network received', { h: 8, w: 12, x: 0, y: 15 },
    [target('sum by (name) (rate(container_network_receive_bytes_total{name=~"$container"}[5m]))', '{{name}}')], { unit: 'Bps' }),
  ts('Network sent', { h: 8, w: 12, x: 12, y: 15 },
    [target('sum by (name) (rate(container_network_transmit_bytes_total{name=~"$container"}[5m]))', '{{name}}')], { unit: 'Bps' }),
  panel('table', 'Memory vs limit', { h: 8, w: 24, x: 0, y: 23 }, [
    target('container_memory_working_set_bytes{name=~"$container"}', '{{name}}', { format: 'table', instant: true }),
    target('container_spec_memory_limit_bytes{name=~"$container"} > 0', '{{name}}', { format: 'table', instant: true }),
  ], { unit: 'bytes', options: { showHeader: true } }),
], {
  variables: [{
    name: 'container', label: 'Container', type: 'query', datasource: DS, refresh: 2, multi: true, includeAll: true,
    allValue: '.+', current: { selected: true, text: ['All'], value: ['$__all'] },
    query: { query: 'label_values(container_last_seen{name!=""}, name)', refId: 'vars' }, sort: 1,
  }],
});
// Join the two instant queries into one row per container
containers.panels.find((p) => p.type === 'table').transformations = [
  { id: 'merge', options: {} },
  { id: 'organize', options: { excludeByName: { Time: true, __name__: true, id: true, image: true, instance: true, job: true, host: true },
    renameByName: { 'Value #A': 'Working set', 'Value #B': 'Limit', name: 'Container' } } },
];

// ------------------------------------------------------------------- probes
nextId = 1;
const probes = dashboard('service-probes', 'Service Probes (Blackbox)', ['devops-lab'], [
  row('Current status', 0),
  stat('Status', { h: 6, w: 24, x: 0, y: 1 }, [target('probe_success', '{{service}}')], { mappings: UPDOWN, steps: UPSTEPS }),
  row('Over time', 7),
  ts('Availability (1 = up)', { h: 8, w: 12, x: 0, y: 8 }, [target('probe_success', '{{service}}')], { min: 0, max: 1 }),
  ts('Response time', { h: 8, w: 12, x: 12, y: 8 }, [target('probe_duration_seconds', '{{service}}')], { unit: 's', min: 0 }),
  panel('bargauge', 'Availability last 24 h', { h: 8, w: 12, x: 0, y: 16 },
    [target('avg_over_time(probe_success[24h]) * 100', '{{service}}')],
    { unit: 'percent', min: 0, max: 100, colorMode: 'thresholds',
      steps: [{ color: 'red', value: null }, { color: 'orange', value: 95 }, { color: 'green', value: 99 }],
      options: { orientation: 'horizontal', displayMode: 'gradient', reduceOptions: { calcs: ['lastNotNull'] } } }),
  ts('HTTP status code', { h: 8, w: 12, x: 12, y: 16 }, [target('probe_http_status_code', '{{service}}')]),
]);

// ------------------------------------------------------------ applications
// Traffic comes from the Ingress gateway (every request goes through it):
//   ingress="frontend"     -> Angular UI (Nginx)
//   ingress="api-gateway"  -> Spring Boot API
// Resource usage comes from the kubelet (per pod / container).
nextId = 1;
const NS = 'namespace="gestion-projets"';
const REQ = 'nginx_ingress_controller_requests{ingress=~"$app"}';
const DUR = 'nginx_ingress_controller_request_duration_seconds';
const pct = (q) => `histogram_quantile(${q}, sum by (le, ingress) (rate(${DUR}_bucket{ingress=~"$app"}[$__rate_interval])))`;
const ERRSTEPS = [{ color: 'green', value: null }, { color: 'orange', value: 1 }, { color: 'red', value: 5 }];
const LATSTEPS = [{ color: 'green', value: null }, { color: 'orange', value: 0.5 }, { color: 'red', value: 1 }];
const POD = (dep) => `pod=~"${dep}-.*"`;

const appRow = (title, dep, ingress, y) => [
  row(title, y),
  stat('Requests/s', { h: 4, w: 4, x: 0, y: y + 1 },
    [target(`sum(rate(nginx_ingress_controller_requests{ingress="${ingress}"}[$__rate_interval]))`)],
    { unit: 'reqps', decimals: 2, colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'blue' }, graph: true }),
  stat('Error rate (5xx)', { h: 4, w: 4, x: 4, y: y + 1 },
    [target(`(sum(rate(nginx_ingress_controller_requests{ingress="${ingress}",status=~"5.."}[$__rate_interval])) or vector(0)) / clamp_min(sum(rate(nginx_ingress_controller_requests{ingress="${ingress}"}[$__rate_interval])), 1e-9) * 100`)],
    { unit: 'percent', decimals: 2, steps: ERRSTEPS }),
  stat('p95 latency', { h: 4, w: 4, x: 8, y: y + 1 },
    [target(`histogram_quantile(0.95, sum by (le) (rate(${DUR}_bucket{ingress="${ingress}"}[$__rate_interval])))`)],
    { unit: 's', decimals: 3, steps: LATSTEPS }),
  stat('CPU (cores)', { h: 4, w: 4, x: 12, y: y + 1 },
    [target(`sum(rate(container_cpu_usage_seconds_total{${NS},${POD(dep)},container!=""}[$__rate_interval]))`)],
    { decimals: 3, colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'purple' }, graph: true }),
  stat('Memory', { h: 4, w: 4, x: 16, y: y + 1 },
    [target(`sum(container_memory_working_set_bytes{${NS},${POD(dep)},container!=""})`)],
    { unit: 'bytes', colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'orange' }, graph: true }),
  stat('Ready / restarts (1h)', { h: 4, w: 4, x: 20, y: y + 1 }, [
    target(`kube_deployment_status_replicas_available{${NS},deployment="${dep}"}`, 'ready'),
    target(`sum(increase(kube_pod_container_status_restarts_total{${NS},${POD(dep)}}[1h])) or vector(0)`, 'restarts'),
  ], { colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'green' } }),
];

const apps = dashboard('applications', 'Applications - Frontend & Backend', ['devops-lab'], [
  ...appRow('Frontend (Angular / Nginx)', 'frontend', 'frontend', 0),
  ...appRow('Backend API (Spring Boot)', 'backend', 'api-gateway', 5),
  row('Traffic', 10),
  ts('Requests per second', { h: 8, w: 12, x: 0, y: 11 },
    [target(`sum by (ingress) (rate(${REQ}[$__rate_interval]))`, '{{ingress}}')], { unit: 'reqps', min: 0 }),
  ts('Responses by status code', { h: 8, w: 12, x: 12, y: 11 },
    [target(`sum by (ingress, status) (rate(${REQ}[$__rate_interval]))`, '{{ingress}} {{status}}')], { unit: 'reqps', min: 0 }),
  ts('Latency percentiles', { h: 8, w: 12, x: 0, y: 19 }, [
    target(pct(0.5), 'p50 {{ingress}}'), target(pct(0.95), 'p95 {{ingress}}'), target(pct(0.99), 'p99 {{ingress}}'),
  ], { unit: 's', min: 0 }),
  ts('Error rate (4xx / 5xx)', { h: 8, w: 12, x: 12, y: 19 }, [
    target(`sum by (ingress) (rate(nginx_ingress_controller_requests{ingress=~"$app",status=~"4.."}[$__rate_interval])) / sum by (ingress) (rate(${REQ}[$__rate_interval])) * 100`, '4xx {{ingress}}'),
    target(`sum by (ingress) (rate(nginx_ingress_controller_requests{ingress=~"$app",status=~"5.."}[$__rate_interval])) / sum by (ingress) (rate(${REQ}[$__rate_interval])) * 100`, '5xx {{ingress}}'),
  ], { unit: 'percent', min: 0 }),
  ts('Requests by HTTP method', { h: 7, w: 8, x: 0, y: 27 },
    [target(`sum by (ingress, method) (rate(${REQ}[$__rate_interval]))`, '{{ingress}} {{method}}')], { unit: 'reqps', min: 0 }),
  ts('Bandwidth (response bytes)', { h: 7, w: 8, x: 8, y: 27 },
    [target(`sum by (ingress) (rate(nginx_ingress_controller_response_size_sum{ingress=~"$app"}[$__rate_interval]))`, '{{ingress}}')], { unit: 'Bps', min: 0 }),
  ts('Upstream (app) response time p95', { h: 7, w: 8, x: 16, y: 27 },
    [target(`histogram_quantile(0.95, sum by (le, ingress) (rate(nginx_ingress_controller_response_duration_seconds_bucket{ingress=~"$app"}[$__rate_interval])))`, '{{ingress}}')],
    { unit: 's', min: 0, description: 'Time spent inside the frontend/backend pod, without the gateway overhead.' }),
  row('Resource usage (pods)', 34),
  ts('CPU per pod (cores)', { h: 8, w: 8, x: 0, y: 35 },
    [target(`sum by (pod) (rate(container_cpu_usage_seconds_total{${NS},container!=""}[$__rate_interval]))`, '{{pod}}')], { decimals: 3, min: 0 }),
  ts('Memory per pod', { h: 8, w: 8, x: 8, y: 35 },
    [target(`sum by (pod) (container_memory_working_set_bytes{${NS},container!=""})`, '{{pod}}')], { unit: 'bytes', min: 0 }),
  ts('Memory vs limit (%)', { h: 8, w: 8, x: 16, y: 35 },
    [target(`sum by (pod) (container_memory_working_set_bytes{${NS},container!=""}) / sum by (pod) (kube_pod_container_resource_limits{${NS},resource="memory"}) * 100`, '{{pod}}')],
    { unit: 'percent', min: 0, max: 100, description: 'Close to 100 % means the pod risks being OOM-killed.' }),
  ts('CPU vs request (%)', { h: 7, w: 12, x: 0, y: 43 },
    [target(`sum by (pod) (rate(container_cpu_usage_seconds_total{${NS},container!=""}[$__rate_interval])) / sum by (pod) (kube_pod_container_resource_requests{${NS},resource="cpu"}) * 100`, '{{pod}}')],
    { unit: 'percent', min: 0, description: 'Above 100 % the pod uses more CPU than it reserved: consider raising its request.' }),
  ts('Memory vs request (%)', { h: 7, w: 12, x: 12, y: 43 },
    [target(`sum by (pod) (container_memory_working_set_bytes{${NS},container!=""}) / sum by (pod) (kube_pod_container_resource_requests{${NS},resource="memory"}) * 100`, '{{pod}}')],
    { unit: 'percent', min: 0, description: 'How well the memory request matches real usage (right-sizing).' }),
], {
  variables: [{
    name: 'app', label: 'Application', type: 'custom', multi: true, includeAll: true, allValue: '.+',
    query: 'frontend,api-gateway', current: { selected: true, text: ['All'], value: ['$__all'] },
    options: [
      { text: 'All', value: '$__all', selected: true },
      { text: 'frontend', value: 'frontend', selected: false },
      { text: 'api-gateway', value: 'api-gateway', selected: false },
    ],
  }],
});
// "Ready / restarts" mixes two meanings: colour restarts red when > 0
for (const p of apps.panels.filter((x) => x.title === 'Ready / restarts (1h)')) {
  p.fieldConfig.overrides = [{ matcher: { id: 'byName', options: 'restarts' }, properties: [
    { id: 'color', value: { mode: 'thresholds' } },
    { id: 'thresholds', value: { mode: 'absolute', steps: [{ color: 'green', value: null }, { color: 'red', value: 1 }] } },
  ] }];
}

// -------------------------------------------------------------- kubernetes
nextId = 1;
const KNS = 'namespace=~"$namespace"';
const k8s = dashboard('kubernetes-workloads', 'Kubernetes Workloads', ['devops-lab'], [
  row('Cluster state', 0),
  stat('Pods running', { h: 4, w: 6, x: 0, y: 1 }, [target(`sum(kube_pod_status_phase{${KNS},phase="Running"})`)],
    { colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'green' } }),
  stat('Pods not ready', { h: 4, w: 6, x: 6, y: 1 }, [target(`sum(kube_pod_status_ready{${KNS},condition="false"}) or vector(0)`)],
    { steps: [{ color: 'green', value: null }, { color: 'red', value: 1 }] }),
  stat('Restarts (24h)', { h: 4, w: 6, x: 12, y: 1 }, [target(`sum(increase(kube_pod_container_status_restarts_total{${KNS}}[24h])) or vector(0)`)],
    { decimals: 0, steps: [{ color: 'green', value: null }, { color: 'orange', value: 1 }, { color: 'red', value: 5 }] }),
  stat('Deployments degraded', { h: 4, w: 6, x: 18, y: 1 },
    [target(`count(kube_deployment_status_replicas_available{${KNS}} < kube_deployment_spec_replicas{${KNS}}) or vector(0)`)],
    { steps: [{ color: 'green', value: null }, { color: 'red', value: 1 }] }),
  panel('table', 'Deployments', { h: 7, w: 12, x: 0, y: 5 }, [
    target(`kube_deployment_spec_replicas{${KNS}}`, '', { format: 'table', instant: true }),
    target(`kube_deployment_status_replicas_available{${KNS}}`, '', { format: 'table', instant: true }),
  ], { options: { showHeader: true } }),
  panel('table', 'Pods', { h: 7, w: 12, x: 12, y: 5 }, [
    target(`sum by (namespace, pod) (kube_pod_status_ready{${KNS},condition="true"})`, '', { format: 'table', instant: true }),
    target(`sum by (namespace, pod) (kube_pod_container_status_restarts_total{${KNS}})`, '', { format: 'table', instant: true }),
  ], { options: { showHeader: true } }),
  row('Usage', 12),
  ts('CPU by namespace (cores)', { h: 8, w: 12, x: 0, y: 13 },
    [target(`sum by (namespace) (rate(container_cpu_usage_seconds_total{${KNS},container!=""}[$__rate_interval]))`, '{{namespace}}')], { decimals: 3, min: 0 }),
  ts('Memory by namespace', { h: 8, w: 12, x: 12, y: 13 },
    [target(`sum by (namespace) (container_memory_working_set_bytes{${KNS},container!=""})`, '{{namespace}}')], { unit: 'bytes', min: 0 }),
  ts('Top pods by CPU', { h: 8, w: 12, x: 0, y: 21 },
    [target(`topk(10, sum by (namespace, pod) (rate(container_cpu_usage_seconds_total{${KNS},container!=""}[$__rate_interval])))`, '{{namespace}}/{{pod}}')], { decimals: 3, min: 0 }),
  ts('Top pods by memory', { h: 8, w: 12, x: 12, y: 21 },
    [target(`topk(10, sum by (namespace, pod) (container_memory_working_set_bytes{${KNS},container!=""}))`, '{{namespace}}/{{pod}}')], { unit: 'bytes', min: 0 }),
  ts('Container restarts', { h: 7, w: 24, x: 0, y: 29 },
    [target(`sum by (namespace, pod) (increase(kube_pod_container_status_restarts_total{${KNS}}[15m]))`, '{{namespace}}/{{pod}}')], { decimals: 0, min: 0 }),
], {
  variables: [{
    name: 'namespace', label: 'Namespace', type: 'query', datasource: DS, refresh: 2, multi: true, includeAll: true,
    allValue: '.+', current: { selected: true, text: ['gestion-projets'], value: ['gestion-projets'] },
    query: { query: 'label_values(kube_namespace_status_phase, namespace)', refId: 'vars' }, sort: 1,
  }],
});
k8s.panels.find((p) => p.title === 'Deployments').transformations = [
  { id: 'merge', options: {} },
  { id: 'organize', options: { excludeByName: { Time: true, __name__: true, instance: true, job: true, cluster: true },
    renameByName: { 'Value #A': 'Desired', 'Value #B': 'Available', deployment: 'Deployment', namespace: 'Namespace' } } },
];
k8s.panels.find((p) => p.title === 'Pods').transformations = [
  { id: 'merge', options: {} },
  { id: 'organize', options: { excludeByName: { Time: true }, renameByName: { 'Value #A': 'Ready', 'Value #B': 'Restarts', pod: 'Pod', namespace: 'Namespace' } } },
];

// Overview: add the application traffic headline
overview.panels.push(
  row('Application traffic (Ingress gateway)', 22),
  ts('Requests per second', { h: 7, w: 8, x: 0, y: 23 },
    [target('sum by (ingress) (rate(nginx_ingress_controller_requests[$__rate_interval]))', '{{ingress}}')], { unit: 'reqps', min: 0 }),
  ts('p95 latency', { h: 7, w: 8, x: 8, y: 23 },
    [target('histogram_quantile(0.95, sum by (le, ingress) (rate(nginx_ingress_controller_request_duration_seconds_bucket[$__rate_interval])))', '{{ingress}}')], { unit: 's', min: 0 }),
  ts('5xx error rate', { h: 7, w: 8, x: 16, y: 23 },
    [target('(sum by (ingress) (rate(nginx_ingress_controller_requests{status=~"5.."}[$__rate_interval])) or sum by (ingress) (rate(nginx_ingress_controller_requests[$__rate_interval])) * 0) / sum by (ingress) (rate(nginx_ingress_controller_requests[$__rate_interval])) * 100', '{{ingress}}')],
    { unit: 'percent', min: 0 }),
);

// --------------------------------------------------------------- backend JVM
// From the Prometheus JMX Exporter agent attached to the backend pod (job="backend-jvm")
nextId = 1;
const J = 'job="backend-jvm"';
const jvm = dashboard('backend-jvm', 'Backend - JVM, Tomcat & DB pool', ['devops-lab'], [
  row('Overview', 0),
  gauge('Heap used', { h: 5, w: 5, x: 0, y: 1 },
    [target(`sum(jvm_memory_used_bytes{${J},area="heap"}) / sum(jvm_memory_max_bytes{${J},area="heap"}) * 100`)]),
  stat('Heap used / max', { h: 5, w: 5, x: 5, y: 1 }, [
    target(`sum(jvm_memory_used_bytes{${J},area="heap"})`, 'used'),
    target(`sum(jvm_memory_max_bytes{${J},area="heap"})`, 'max'),
  ], { unit: 'bytes', colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'blue' } }),
  stat('Time in GC', { h: 5, w: 4, x: 10, y: 1 },
    [target(`sum(rate(jvm_gc_collection_seconds_sum{${J}}[$__rate_interval])) * 100`)],
    { unit: 'percent', decimals: 2, steps: [{ color: 'green', value: null }, { color: 'orange', value: 5 }, { color: 'red', value: 10 }],
      description: 'Share of wall time spent in garbage collection. Above 10 % the heap is too small for the load.' }),
  stat('Live threads', { h: 5, w: 3, x: 14, y: 1 }, [target(`jvm_threads_current{${J}}`)],
    { colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'purple' } }),
  stat('Uptime', { h: 5, w: 3, x: 17, y: 1 }, [target(`time() - process_start_time_seconds{${J}}`)],
    { unit: 'dtdurations', colorMode: 'fixed', color: { mode: 'fixed', fixedColor: 'green' } }),
  stat('Deadlocked threads', { h: 5, w: 4, x: 20, y: 1 }, [target(`jvm_threads_deadlocked{${J}}`)],
    { steps: [{ color: 'green', value: null }, { color: 'red', value: 1 }] }),

  row('Memory', 6),
  ts('Heap: used, committed, max', { h: 8, w: 12, x: 0, y: 7 }, [
    target(`sum(jvm_memory_used_bytes{${J},area="heap"})`, 'used'),
    target(`sum(jvm_memory_committed_bytes{${J},area="heap"})`, 'committed'),
    target(`sum(jvm_memory_max_bytes{${J},area="heap"})`, 'max'),
  ], { unit: 'bytes', min: 0 }),
  ts('Non-heap: used, committed', { h: 8, w: 12, x: 12, y: 7 }, [
    target(`sum(jvm_memory_used_bytes{${J},area="nonheap"})`, 'used'),
    target(`sum(jvm_memory_committed_bytes{${J},area="nonheap"})`, 'committed'),
  ], { unit: 'bytes', min: 0 }),
  ts('Heap pools (Eden, Survivor, Old/Tenured)', { h: 8, w: 12, x: 0, y: 15 },
    [target(`jvm_memory_pool_used_bytes{${J},pool=~".*(Eden|Survivor|Old|Tenured).*"}`, '{{pool}}')], { unit: 'bytes', min: 0 }),
  ts('Non-heap pools (Metaspace, CodeHeap, Class space)', { h: 8, w: 12, x: 12, y: 15 },
    [target(`jvm_memory_pool_used_bytes{${J},pool!~".*(Eden|Survivor|Old|Tenured).*"}`, '{{pool}}')], { unit: 'bytes', min: 0 }),
  ts('Allocation rate', { h: 7, w: 12, x: 0, y: 23 },
    [target(`sum by (pool) (rate(jvm_memory_pool_allocated_bytes_total{${J}}[$__rate_interval]))`, '{{pool}}')],
    { unit: 'Bps', min: 0, description: 'How fast the application creates objects; drives young-generation GC frequency.' }),
  ts('Direct / mapped buffers', { h: 7, w: 12, x: 12, y: 23 },
    [target(`jvm_buffer_pool_used_bytes{${J}}`, '{{pool}}')], { unit: 'bytes', min: 0 }),

  row('Garbage collection', 30),
  ts('GC pause time per second (by collector)', { h: 8, w: 8, x: 0, y: 31 },
    [target(`rate(jvm_gc_collection_seconds_sum{${J}}[$__rate_interval])`, '{{gc}}')],
    { unit: 's', min: 0, description: 'Seconds of GC per second of wall time.' }),
  ts('GC collections per minute', { h: 8, w: 8, x: 8, y: 31 },
    [target(`rate(jvm_gc_collection_seconds_count{${J}}[$__rate_interval]) * 60`, '{{gc}}')], { min: 0 }),
  ts('Average pause duration', { h: 8, w: 8, x: 16, y: 31 },
    [target(`rate(jvm_gc_collection_seconds_sum{${J}}[$__rate_interval]) / clamp_min(rate(jvm_gc_collection_seconds_count{${J}}[$__rate_interval]), 1e-9)`, '{{gc}}')],
    { unit: 's', min: 0 }),

  row('Threads, classes, CPU', 39),
  ts('Threads', { h: 8, w: 8, x: 0, y: 40 }, [
    target(`jvm_threads_current{${J}}`, 'live'), target(`jvm_threads_daemon{${J}}`, 'daemon'), target(`jvm_threads_peak{${J}}`, 'peak'),
  ], { min: 0 }),
  ts('Thread states', { h: 8, w: 8, x: 8, y: 40 },
    [target(`jvm_threads_state{${J}}`, '{{state}}')], { min: 0 }),
  ts('Process CPU (cores) and open files', { h: 8, w: 8, x: 16, y: 40 }, [
    target(`rate(process_cpu_seconds_total{${J}}[$__rate_interval])`, 'CPU cores'),
    target(`process_open_fds{${J}} / process_max_fds{${J}} * 100`, 'open files % of max'),
  ], { decimals: 3, min: 0 }),
  ts('Classes loaded', { h: 7, w: 12, x: 0, y: 48 },
    [target(`jvm_classes_currently_loaded{${J}}`, 'loaded')], { min: 0 }),
  ts('JIT compilation time', { h: 7, w: 12, x: 12, y: 48 },
    [target(`rate(jvm_compilation_time_seconds_total{${J}}[$__rate_interval])`, 'compilation')], { unit: 's', min: 0 }),

  row('Tomcat (HTTP server inside the backend)', 55),
  ts('Requests per second', { h: 8, w: 6, x: 0, y: 56 }, [
    target(`sum(rate(tomcat_requestcount_total{${J}}[$__rate_interval]))`, 'requests'),
    target(`sum(rate(tomcat_errorcount_total{${J}}[$__rate_interval]))`, 'errors'),
  ], { unit: 'reqps', min: 0 }),
  ts('Average processing time', { h: 8, w: 6, x: 6, y: 56 },
    [target(`sum(rate(tomcat_processing_seconds_total{${J}}[$__rate_interval])) / clamp_min(sum(rate(tomcat_requestcount_total{${J}}[$__rate_interval])), 1e-9)`, 'avg')],
    { unit: 's', min: 0 }),
  ts('Worker threads busy vs max', { h: 8, w: 6, x: 12, y: 56 }, [
    target(`sum(tomcat_threadpool_currentthreadsbusy{${J}})`, 'busy'),
    target(`sum(tomcat_threadpool_currentthreadcount{${J}})`, 'in pool'),
    target(`sum(tomcat_threadpool_maxthreads{${J}})`, 'max'),
  ], { min: 0 }),
  ts('Open connections', { h: 8, w: 6, x: 18, y: 56 },
    [target(`sum(tomcat_threadpool_connectioncount{${J}})`, 'connections')], { min: 0 }),

  row('Database connection pool (HikariCP)', 64),
  ts('Connections', { h: 8, w: 16, x: 0, y: 65 }, [
    target(`sum(hikaricp_activeconnections{${J}})`, 'active'),
    target(`sum(hikaricp_idleconnections{${J}})`, 'idle'),
    target(`sum(hikaricp_totalconnections{${J}})`, 'total'),
  ], { min: 0 }),
  stat('Threads waiting for a connection', { h: 8, w: 8, x: 16, y: 65 },
    [target(`sum(hikaricp_threadsawaitingconnection{${J}})`)],
    { steps: [{ color: 'green', value: null }, { color: 'red', value: 1 }], graph: true,
      description: 'Anything above 0 for a while means the pool is exhausted or the database is slow.' }),
]);
// "Heap used / max" shows two byte values; uptime panels keep their own unit
jvm.panels.find((p) => p.title === 'Process CPU (cores) and open files').fieldConfig.overrides = [
  { matcher: { id: 'byName', options: 'open files % of max' }, properties: [{ id: 'unit', value: 'percent' }, { id: 'custom.axisPlacement', value: 'right' }] },
];

const out = path.join(__dirname, 'dashboards');
fs.mkdirSync(out, { recursive: true });
for (const d of [overview, apps, jvm, k8s, host, containers, probes]) {
  fs.writeFileSync(path.join(out, `${d.uid}.json`), JSON.stringify(d, null, 2) + '\n');
  console.log('wrote', `${d.uid}.json`, `(${d.panels.length} panels)`);
}
