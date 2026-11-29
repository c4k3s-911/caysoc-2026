// Local OpenAI-compatible proxy used by OpenCode V1, which hardcodes a 32000
// token output request. Free/tier-limited upstreams reject that, so we clamp
// max_tokens to a sustainable value. Loopback only; credentials stay on host.
import { Router } from 'express';

const router = Router();
const MAX = Number(process.env.LLM_PROXY_MAX_TOKENS || 4096);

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
