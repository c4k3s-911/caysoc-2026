// Local OpenAI-compatible proxy used by OpenCode V1, which hardcodes a 32000
// token output request. Free/tier-limited upstreams reject that, so we clamp
// max_tokens to a sustainable value. Loopback only; credentials stay on host.
import { Router } from 'express';
import { catalog, filter, group, fingerprint } from './catalog.js';

const router = Router();
const MAX = Number(process.env.LLM_PROXY_MAX_TOKENS || 4096);
const BASE = process.env.FREELLMAPI_BASE_URL || 'http://127.0.0.1:3001/v1';

const PROVIDERS = {
  groq: {
    base: process.env.CAYSOC_GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    key: process.env.CAYSOC_GROQ_KEY || '',
  },
  openrouter: {
    base: process.env.CAYSOC_OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
    key: process.env.CAYSOC_OPENROUTER_KEY || '',
  },
};

router.get('/health', (_req, res) => res.json({ ok: true, module: 'caysoc-llm-proxy', maxTokens: MAX }));

// Full catalog — every model FreeLLMAPI offers, not a handpicked subset.
router.get('/catalog', async (req, res) => {
  const c = await catalog(String(req.query.refresh) === '1');
  const q = String(req.query.q || '');
  const availableOnly = String(req.query.available) === '1';
  const list = filter(c.models, q, availableOnly);
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  res.json({
    governed: true,
    total: c.models.length,
    available: c.models.filter(m => m.available).length,
    families: group(c.models),
    fingerprint: fingerprint(),
    fetched_at: new Date(c.at).toISOString(),
    error: c.error,
    count: list.length,
    models: list.slice(0, limit),
    base_url: BASE,
  });
});

// One-click probe: send a tiny prompt to any model, return verdict.
router.post('/catalog/probe', async (req, res) => {
  const model = String(req.body?.model || '');
  if (!model) return res.status(400).json({ error: 'model_required' });
  const key = process.env.FREELLMAPI_KEY || '';
  const start = Date.now();
  try {
    const r = await fetch(BASE + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with exactly OK' }], max_tokens: 16 }),
    });
    const body = await r.json().catch(() => ({}));
    const text = body.choices?.[0]?.message?.content || '';
    res.json({ model, ok: r.ok && !!text, status: r.status, ms: Date.now() - start, text: String(text).slice(0, 80), error: body.error?.message || null });
  } catch (e) {
    res.status(502).json({ model, ok: false, ms: Date.now() - start, error: String(e && e.message || e) });
  }
});

async function forward(provider, path, body, res) {
  const p = PROVIDERS[provider];
  if (!p || !p.key) return res.status(404).json({ error: 'provider_not_configured' });
  try {
    const r = await fetch(p.base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${p.key}`,
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    res.status(r.status);
    const ct = r.headers.get('content-type') || 'application/json';
    res.set('content-type', ct);
    res.send(text);
  } catch (e) {
    res.status(502).json({ error: 'upstream_failed', message: String(e && e.message || e) });
  }
}

router.post('/:provider/v1/chat/completions', (req, res) => {
  const body = req.body || {};
  const requested = Number(body.max_tokens || 0);
  body.max_tokens = requested > 0 ? Math.min(requested, MAX) : MAX;
  forward(req.params.provider, '/chat/completions', body, res);
});

router.get('/:provider/v1/models', (req, res) => forward(req.params.provider, '/models', null, res));

export default router;
