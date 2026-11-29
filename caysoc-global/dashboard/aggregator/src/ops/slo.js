// Agent SLO scoring and model failover. Consumes the existing ops snapshot;
// no new data source. All changes are audited through the governance log.
import fs from 'fs';
import path from 'path';
import { recordAudit } from '../governance/store.js';

const STATE_FILE = path.join(process.env.GOV_DATA_DIR || './data/governance', 'slo-state.json');
const ROTATE_COOLDOWN_MS = Number(process.env.OPS_FAILOVER_COOLDOWN_MS || 1800000);
const MIN_RUNS = Number(process.env.OPS_FAILOVER_MIN_RUNS || 5);
const MIN_IMPROVEMENT = Number(process.env.OPS_FAILOVER_MIN_IMPROVEMENT || 10);

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); }
  catch { return { lastRotationAt: null, currentModel: null, auto: true, history: [] }; }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

export function buildSLO(analysis) {
  const agents = (analysis.agents || []).map(a => ({
    id: a.id,
    name: a.name,
    status: a.status,
    model: a.model,
    runs24h: a.runs24h,
    successRate: a.successRate,
    failures24h: a.failures24h,
    avgDurationSec: a.avgDurationSec,
    p95DurationSec: a.p95DurationSec,
    lastRunAt: a.lastRunAt,
    lastStatus: a.lastStatus,
    sla: a.failures24h === 0 && a.successRate >= 80 ? 'healthy' : a.successRate >= 50 ? 'degraded' : 'breached',
  }));
  const models = (analysis.models || []).map(m => ({
    model: m.model,
    runs: m.runs,
    successRate: m.successRate,
    avgDurationSec: m.avgDurationSec,
  }));
  const weighted = models.reduce((n, m) => n + m.runs, 0) || 1;
  const portfolioSuccess = Math.round(models.reduce((n, m) => n + m.successRate * m.runs, 0) / weighted);
  return {
    generated_at: new Date().toISOString(),
    agents,
    models,
    portfolioSuccess,
    breached: agents.filter(a => a.sla === 'breached').length,
    degraded: agents.filter(a => a.sla === 'degraded').length,
    state: readState(),
  };
}

export function recommend(slo, currentModel) {
  const current = slo.models.find(m => m.model === currentModel);
  const currentRate = current ? current.successRate : 0;
  const candidates = slo.models.filter(m => m.runs >= MIN_RUNS && m.successRate >= currentRate + MIN_IMPROVEMENT && m.model !== currentModel);
  candidates.sort((a, b) => b.successRate - a.successRate || b.runs - a.runs);
  return {
    currentModel: currentModel || null,
    currentRate,
    recommended: candidates[0]?.model || null,
    reason: candidates[0]
      ? `${candidates[0].model}: ${candidates[0].successRate}% vs ${currentRate}% over ${candidates[0].runs} runs`
      : current
        ? `No model improved by >=${MIN_IMPROVEMENT}% over ${currentRate}% (min ${MIN_RUNS} runs)`
        : 'No model data yet',
    candidates: candidates.slice(0, 5),
  };
}

export function canRotate(state) {
  if (!state.lastRotationAt) return true;
  return Date.now() - Date.parse(state.lastRotationAt) >= ROTATE_COOLDOWN_MS;
}

function token() {
  try {
    const parsed = JSON.parse(process.env.CAYSOC_GOV_TOKENS || '[]');
    return parsed.find(t => t.role === 'operator' || t.role === 'board')?.token || null;
  } catch { return null; }
}

export async function rotate(model, actor, dryRun = false) {
  const base = String(process.env.PAPERCLIP_BASE_URL || 'http://127.0.0.1:3100').replace(/\/$/, '');
  const headers = { 'content-type': 'application/json' };
  const t = token();
  if (t) headers.authorization = `Bearer ${t}`;
  const agents = await (await fetch(`${base}/api/companies/${process.env.PAPERCLIP_COMPANY_ID || ''}/agents`, { headers })).json().catch(() => []);
  // discover company when no explicit id
  let list = Array.isArray(agents) ? agents : agents.agents || [];
  if (!list.length) {
    const cs = await (await fetch(`${base}/api/companies`, { headers })).json();
    const c = (Array.isArray(cs) ? cs : cs.companies || []).find(x => /caysoc/i.test(x.name));
    if (c) list = (await (await fetch(`${base}/api/companies/${c.id}/agents`, { headers })).json()).agents || [];
  }
  const changed = [];
  for (const a of list) {
    if (dryRun) { changed.push({ id: a.id, name: a.name, ok: true, dryRun: true }); continue; }
    const r = await fetch(`${base}/api/agents/${a.id}`, {
      method: 'PATCH', headers,
      body: JSON.stringify({ adapterConfig: { ...(a.adapterConfig || {}), model, timeoutSec: a.adapterConfig?.timeoutSec || 240, graceSec: a.adapterConfig?.graceSec || 30 } }),
    });
    changed.push({ id: a.id, name: a.name, ok: r.ok });
    await fetch(`${base}/api/agents/${a.id}/clear-error`, { method: 'POST', headers, body: '{}' }).catch(() => {});
  }
  if (!dryRun) {
    const state = readState();
    state.lastRotationAt = new Date().toISOString();
    state.currentModel = model;
    state.history = (state.history || []).concat([{ at: state.lastRotationAt, model, by: actor?.name || 'system', ok: changed.every(c => c.ok) }]).slice(-30);
    writeState(state);
    recordAudit(actor, 'ops.model_rotated', 'model', model, { count: changed.length, ok: changed.every(c => c.ok) });
  }
  cacheBust();
  return { model, dryRun, changed: changed.length, results: changed };
}

let bust = () => {};
function cacheBust() { bust(); }
export function setCacheBust(fn) { bust = fn; }

export function sloState() { return readState(); }
