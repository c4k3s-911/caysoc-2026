// Read-only CayScaN "integration view" used when no live CayScaN API is
// configured. It never runs offensive tooling and never claims a live link —
// it just reports governed signals already present in the CaySoc modules.
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.env.GOV_DATA_DIR || './data/governance');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')); }
  catch { return fallback; }
}

export function buildLocalCayscanView() {
  const findings = readJson('gov-store.json', { findings: [] }).findings || [];
  const assets = readJson('assets-store.json', { assets: {} }).assets || {};
  const signals = readJson('community-signals.json', { indicators: [] }).indicators || [];

  const cayscanFindings = findings.filter(f =>
    /cayscan|scan|exposure/i.test(String(f.company || '') + ' ' + String(f.title || '')));
  const severity = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of cayscanFindings) severity[f.severity] = (severity[f.severity] || 0) + 1;

  const darkweb = signals.filter(s => s.type === 'darkweb_mention').length;
  const onion = (readJson('assets-store.json', { onion: [] }).onion || []).length;

  return {
    enabled: true,
    ok: true,
    live: false,
    source: 'governed-internal-aggregates',
    note: 'No live CayScaN API configured. Read-only governed signals only; no offensive tooling or live scan data.',
    summary: {
      governed_findings: cayscanFindings.length,
      severity,
      assets_total: Object.keys(assets).length,
      darkweb_signals: darkweb,
      onion_sightings: onion,
    },
    alerts: severity.critical + severity.high,
    sensors: null,
    governed: true,
  };
}
