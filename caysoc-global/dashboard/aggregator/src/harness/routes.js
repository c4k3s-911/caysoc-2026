// Read-only viewer for the DeepSeek harness audit outputs. No offensive
// actions are exposed here — this only lists/report on files already written
// by ~/deepseek-harness/audit/*.py on the host.
import { Router } from 'express';
import fs from 'fs';
import path from 'path';

const router = Router();
const ROOT = process.env.HARNESS_ROOT || '/data/deepseek-harness/audit_output';

function files() {
  try {
    return fs.readdirSync(ROOT)
      .filter(n => n.endsWith('.json'))
      .map(n => {
        const p = path.join(ROOT, n);
        const st = fs.statSync(p);
        let preview = '';
        try { preview = JSON.stringify(JSON.parse(fs.readFileSync(p, 'utf8'))).slice(0, 400); }
        catch { preview = fs.readFileSync(p, 'utf8').slice(0, 400); }
        return { name: n, bytes: st.size, modified: st.mtime.toISOString(), preview };
      })
      .sort((a, b) => b.modified.localeCompare(a.modified));
  } catch { return []; }
}

router.get('/health', (_req, res) => res.json({ ok: true, module: 'caysoc-deepseek-harness-ui', governed: true }));

router.get('/summary', (_req, res) => {
  const list = files();
  res.json({
    governed: true,
    read_only: true,
    note: 'Read-only view of DeepSeek harness audit outputs. No scans or offensive actions can be triggered from this page.',
    count: list.length,
    files: list,
  });
});

router.get('/report/:name', (req, res) => {
  const name = String(req.params.name || '');
  if (!/^[A-Za-z0-9._-]+\.json$/.test(name)) return res.status(400).json({ error: 'invalid_name' });
  try {
    const raw = fs.readFileSync(path.join(ROOT, name), 'utf8');
    res.type('application/json').send(raw);
  } catch { res.status(404).json({ error: 'not_found' }); }
});

export default router;
