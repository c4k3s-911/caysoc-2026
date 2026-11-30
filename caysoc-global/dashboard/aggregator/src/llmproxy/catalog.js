// Full FreeLLMAPI model catalog with local caching. Reads the live /v1/models
// endpoint; exposes every model (not a hardcoded subset) for the dashboard.
import crypto from 'crypto';

const BASE = process.env.FREELLMAPI_BASE_URL || 'http://127.0.0.1:3001/v1';
const CACHE_MS = Number(process.env.FREELLMAPI_CATALOG_CACHE_MS || 60000);
let cache = { at: 0, models: [], error: null };

function key() {
  return process.env.FREELLMAPI_KEY || '';
}

export async function catalog(force = false) {
  if (!force && cache.models.length && Date.now() - cache.at < CACHE_MS) return cache;
  try {
    const r = await fetch(BASE + '/models', { headers: { authorization: `Bearer ${key()}` } });
    const body = await r.json();
    const models = (body.data || []).map(m => ({
      id: m.id,
      name: m.name || m.id,
      available: !!m.available,
      context_length: m.context_length || m.context_window || null,
      capabilities: Array.isArray(m.capabilities) ? m.capabilities : [],
      owned_by: m.owned_by || null,
    })).sort((a, b) => a.id.localeCompare(b.id));
    cache = { at: Date.now(), models, error: null };
  } catch (e) {
    cache = { at: Date.now(), models: cache.models, error: String(e && e.message || e) };
  }
  return cache;
}

export function filter(models, q, availableOnly) {
  const term = String(q || '').trim().toLowerCase();
  return models.filter(m => {
    if (availableOnly && !m.available) return false;
    if (!term) return true;
    return m.id.toLowerCase().includes(term) || m.name.toLowerCase().includes(term) || String(m.owned_by || '').toLowerCase().includes(term);
  });
}

export function group(models) {
  const out = {};
  for (const m of models) {
    const family = m.id.split(/[/-]/)[0].replace(/[^a-z0-9]/gi, '') || 'other';
    out[family] = (out[family] || 0) + 1;
  }
  return out;
}

export const fingerprint = () => crypto.createHash('sha256').update(JSON.stringify(cache.models.map(m => m.id))).digest('hex').slice(0, 12);
