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

const out = path.join(__dirname, 'dashboards');
fs.mkdirSync(out, { recursive: true });
for (const d of [overview, host, containers, probes]) {
  fs.writeFileSync(path.join(out, `${d.uid}.json`), JSON.stringify(d, null, 2) + '\n');
  console.log('wrote', `${d.uid}.json`, `(${d.panels.length} panels)`);
}
