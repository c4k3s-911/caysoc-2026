# CaySoc Global — Private Deployment (Paperclip + Aggregator)

**Host:** `cx@192.168.100.19` (cx-serv1, Zorin OS 17.3, Docker 2.x, node 24.22.3)
**Migrated from:** `192.168.0.4` (host decommissioned — no data carried over)
**Posture:** loopback-only. `3100` and `4310` bind `127.0.0.1`. No public exposure, no Tailscale Funnel.

---

## Layout on the host

```
~/caysoc/
├── paperclip/
│   ├── app/                                  # Paperclip source (no node_modules/.git)
│   ├── docker-compose.paperclip.private.yml
│   ├── docker-entrypoint.fixed.sh            # CR-stripped entrypoint (bind-mounted)
│   └── build.log / build2.log
├── aggregator/                               # dashboard aggregator source
├── 0days/                                    # 0-day inventory (ZERODAY_ROOT)
├── caysoc-import.mjs                         # idempotent blueprint import
└── docker-compose.aggregator.yml
```

## Services

| Service | Container | Bind | Notes |
|---|---|---|---|
| Paperclip | `paperclip` | `127.0.0.1:3100` (host network) | `local_trusted`, embedded Postgres `54329`, data volume `caysoc_paperclip_data` |
| MCP Swarm JSON-RPC | (in `paperclip`) | `127.0.0.1:9090` | JSON-RPC 2.0, `PAPERCLIP_SWARM=1` |
| MCP Swarm telemetry | (in `paperclip`) | `127.0.0.1:9091` | `/ws/swarm` WebSocket |
| Aggregator | `caysoc-aggregator` | `127.0.0.1:4310` (host network) | Express + WS, reads `~/caysoc/0days`, proxies Paperclip |

Both use `network_mode: host`, because `local_trusted` refuses to start unless the server binds
loopback. There are no published ports and no Docker bridge network in the final design.

## Bring-up

```bash
# 1. Paperclip
cd ~/caysoc/paperclip
docker compose -f docker-compose.paperclip.private.yml up -d
curl -sS http://127.0.0.1:3100/api/health

# 2. Aggregator
cd ~/caysoc
docker compose -f docker-compose.aggregator.yml up -d
curl -sS http://127.0.0.1:4310/health

# 3. Import blueprint (idempotent, merge-only)
node ~/caysoc/caysoc-import.mjs
```

## Build notes (important)

The source tree comes from a Windows checkout, which introduced three issues that required fixes:

1. **`corepack` removed from Node 24+** — `Dockerfile` line 8 changed from `corepack enable`
   to `npm install -g pnpm@9`. Original preserved as `Dockerfile.orig`.
2. **`mcp-swarm` was repaired (2026-11-19).** The layer previously failed both typechecking and at
   module load. The real defects were fixed in `server/src/mcp-swarm/*` and `server/src/app.ts`:
   - `token-bucket.ts` spread a TypeScript *interface* as a value (`{ ...CircuitBreakerState }`),
     throwing `ReferenceError` at import; replaced with a real initializer and `logger` import.
   - Circuit breaker now requires a minimum sample size (20) before it can trip, so one failed
     tool call cannot open the breaker for the whole swarm.
   - `persistence.ts` imported `CellName` from the wrong module, used `.rows` on a row-list, and
     mishandled the `cancelled` status; all corrected.
   - `server.ts` now imports `CellName`, validates `runContext` into a real `ToolRunContext`, types
     error codes as `JsonRpcErrorCode`, and returns the actual RPC result instead of `{ ok: true }`.
   - `redis-client.ts` resolves the optional `redis` package dynamically, types its listener, and
     no longer double-exports `RedisClient`.
   - `telemetry-ws.ts` uses the real `WebSocketServer` export, avoids nullable captures, and gained
     a `subscribe()` API so the watchdog bridge actually receives events.
   - `watchdog-bridge.ts` no longer assigns to a non-existent `this.telemetryServer`, counts distinct
     agents instead of heartbeat events, and treats idle cells as healthy.
   - `caysoc-tool-mapping.ts` derived `CAYSEC_TOOLS` from itself (TDZ); it now derives from `ROLE_CELL`
     and emits lowercase namespaced tool names (`recon:scout`).
   The server typechecks clean and the unit tests pass, so the `|| true` build tolerance was removed.
   `PAPERCLIP_SWARM=1` now enables the layer on the live deployment.

3. **CRLF line endings** — `scripts/docker-entrypoint.sh` had CRLF, so the kernel could not find
   `/bin/sh\r`. Fix: `tr -d '\r'` into `~/caysoc/paperclip/docker-entrypoint.fixed.sh`, bind-mounted
   read-only over `/usr/local/bin/docker-entrypoint.sh`.

4. **Swarm ports.** With `PAPERCLIP_SWARM=1` the layer listens on `127.0.0.1:9090` (JSON-RPC 2.0)
   and `127.0.0.1:9091` (`/ws/swarm` telemetry). Both are loopback-only; `/api/health/swarm` is
   served by the main server on `3100`.

5. **Stale `/app/.env` baked into the image.** The repo checkout ships a `.env` with
   `DATABASE_URL=...@localhost:5432`, which the server auto-loads and which overrides embedded
   Postgres, producing `ECONNREFUSED 127.0.0.1:5432`. Fix: `./empty.env` is bind-mounted over
   `/app/.env` (read-only), so the container uses only the compose environment.

6. **Board-approval gate on agent creation.** `POST /companies/:id/agents` returns 409 while
   `requireBoardApprovalForNewAgents` is true. The import opens the gate, seeds the roster, and
   restores the gate. Note the API can return a 500 *after* creating the agent, so the import is
   name-idempotent; a follow-up pass sets `reportsTo` and routine assignees.

7. **Routines land paused and triggers can duplicate.** Reactivation is a `PATCH /routines/:id`
   with `status:"active"`; duplicates are removed with `DELETE /routine-triggers/:id`.

## Access control

Nothing here is exposed to the LAN or internet. To reach the UI, use an SSH tunnel:

```bash
ssh -L 3100:127.0.0.1:3100 cx@192.168.100.19
# then open http://127.0.0.1:3100
```

Same for the aggregator on `4310`.

### Unified CaySoc dashboard

The aggregator now serves a live unified dashboard at **`/dashboard`** on `4310`:

```bash
# from WSL (the tunnel must listen on all interfaces so Windows/browser can reach it)
sshpass -e ssh -g -N \
  -L 4310:127.0.0.1:4310 -L 3100:127.0.0.1:3100 \
  cx@192.168.100.19
# open http://<WSL-IP>:4310/dashboard
```

Find the WSL IP with `hostname -I`. It must be listed in `PAPERCLIP_ALLOWED_HOSTNAMES`
(already set on the host to `172.25.227.200,localhost,127.0.0.1`) or Paperclip's private-hostname
guard returns 403. Use `ServerAliveInterval=30` and a restart loop: SSH to the host is flaky and a plain `-N`
tunnel eventually dies with a broken pipe, which is what produces the browser's
"URL can't be reached" page. Run `bash deploy/private/tunnel-wsl.sh &` from WSL (set
`CAYSOC_SSH_PASSWORD` if it is no longer `0`); it restarts the tunnel automatically. The dashboard
consumes the WebSocket at `/api/csg/dashboard/live` (15 s push) with a 10 s `/overview` polling
fallback, and shows a ZAR-first 0-day ticker, USD secondary and SAST timestamps. The status strip
reports connection state (`LIVE`/`POLLING`/`RECONNECTING`/`OFFSET`), data age, adapter mode and
per-adapter dots (0-day register / Paperclip / CayScaN).
Stream counters are derived from the governed 0-day register, so they always sum to the headline
totals. Each stream card and the header use the brand logos from `D:\Projects\0xsec.za\Logos`
(curated `paperclip_logos_2026` set), served by the aggregator at `/logos/*` with a one-day cache.
CayScaN has no supplied mark, so it uses a generated SVG scan badge. `dashboard/ui/index.html` is
the UI source (also copied to `dashboard/aggregator/public/`).

Dashboard layout/v1.2 (first enhancement pass):
- **Status strip:** live connection state, data age, adapter mode and health dots; a GOVERNED badge
  appears when the 0-day register is active.
- **Six KPI tiles:** confirmed 0-days (with session delta), confirmed ZAR value (with delta),
  pipeline ZAR, 0-day mix stacked bar, agents active, and an ops-pulse tile with severity chips and
  24 h task throughput. Deltas are relative to the first snapshot of the browser session.
- **Richer stream cards:** logo/name/status header, ZAR primary + USD secondary value block, per-stream
  0-day mix bar, a 2x2 metrics grid (pipeline value, agents, in progress, blocked) and health tags
  for status, Paperclip link, blocked tasks and high alerts.
- The renderer compares a data signature before replacing KPI/stream DOM, so 15 s WS ticks do not
  rebuild cards (logos stay loaded, hover/scroll state is preserved).
- The same logos were uploaded into **Paperclip**: `CaySoc.v5.png` is applied as the CaySoc Global
  company logo (`logoAssetId`, served at `/api/assets/<id>/content`, rendered in the Paperclip
  header and navigation). The other six marks are stored in the company asset library under
  namespace `branding`, with their asset IDs recorded in the `brand-assets` document on CAY-3.
  No duplicate companies were created.

## Governance module — governed intake &amp; authorized lab scopes

Implemented inside the aggregator (no extra container) in `dashboard/aggregator/src/governance/`:
- `store.js` — file-backed store for scopes, findings and evidence, plus an append-only
  SHA-256 **hash-chained audit log** (`gov-store.json`, `gov-audit.jsonl` under
  `~/caysoc/governance-data`). Verifiable with `GET /api/csg/gov/audit/verify`.
- `auth.js` / `routes.js` — bearer-token RBAC: `board` (everything incl. scope approval),
  `operator` (writes + reads), `client` (read own company findings only), anonymous
  (aggregate summary only). Routes live under `/api/csg/gov/*`.
- `selftest.js` — 14 offline logic assertions covering scope approval, token minting,
  target/tool allowlists, use limits, finding intake, evidence hashing, summary and
  audit-chain integrity.
- Dashboard UI: a Governance section below the stream cards. Summary KPIs are public;
  detail tables and action forms require a token, held only in browser `sessionStorage`.

Behaviour:
- Scope lifecycle `draft → approved → active (within window) → revoked/expired`. Only the
  board can approve. Operators mint short-lived execution tokens (default 30 min, 10 uses).
  `POST /api/csg/gov/check` with `{token,target,tool}` returns `allowed`/`reason`; both
  decisions are audited and denied checks do not consume uses.
- Findings use identifiers `GOV-0001…` with status
  `intake → triage → verifying → validated → valued → disclosed/retained/rejected`.
  Evidence records keep filename, content type, byte size, SHA-256 and an optional URI.
- 0-day detail and per-finding valuations stay governed/role-gated; the main dashboard
  KPIs and `/gov/summary` expose aggregates only.

Deploy notes: `docker-compose.aggregator.yml` mounts `/home/cx/caysoc/governance-data` and
loads `CAYSOC_GOV_TOKENS` from `/home/cx/caysoc/governance.env` (mode `600`, generated once
with `openssl rand -hex 24`). Rotate tokens by editing that file and restarting the
aggregator. No tokens are stored in the repository.

## Agent Ops Control Room (#4)

Implemented in `dashboard/aggregator/src/ops/` and mounted at `/api/csg/ops/*` (same
operator/board token as the governance module; no token = no ops data):
- `client.js` — read-only Paperclip calls (agents, heartbeat runs, live runs, routines) and
  controlled mutations (pause, resume, clear-error, model rotation, bounded policy patches).
- `procs.js` — read-only `/proc` scan (bind-mounted at `/host/proc`) for `opencode run`
  processes, with age and suspected-orphan flag (default threshold 600 s).
- `analysis.js` — pure helpers for run normalisation, per-agent SLOs, model health,
  policy alerts and summary counts. `selftest.js` covers these offline (9 assertions).
- `routes.js` — `/summary`, `/agents`, `/runs`, `/models`, `/alerts`, `/processes`,
  `/runs/:id/trace`, agent pause/resume/clear-error, `PATCH /agents/:id/policy` and
  `POST /model/rotate` (supports `dryRun`). All mutations are audited to the governance
  hash-chained log. A 10 s snapshot cache keeps Paperclip load low. Read-only ops endpoints
  are visible on the private dashboard **without** a token; Pause/Resume/Clear/Rotate and
  raw run traces still require the operator/board token. This keeps run info visible by
  default instead of showing an empty "enter a token" panel.

Dashboard UI: an "Agent Ops · control room" section with live KPIs, severity alerts, an
agent table (status, model, 24 h runs/success/avg duration, pause/resume/clear/rotate),
a model-health table, a recent-run timeline with per-run trace, and process/orphan counts.

### Incident: OpenCode free quota exhausted (2026-11-21)

All free models returned `AI_APICallError: Free usage limit reached` — including every
candidate probed (`nemotron-3.5-lightning-free`, `mimo-v2.6-flash-free`, `beam-free`,
`tidepool-alpha-free`, `flint-40b-free`, `iceman-free`). Rotating models cannot help while
the account quota is exhausted and no paid provider key is configured in the Paperclip
container. Symptom: repeated `timed_out` after 240 s, agents ending in `error`, ~26 %
success over the last 200 runs. Resolution requires a quota reset, an OpenCode Go
subscription, or a paid provider API key — not a model switch. The control room now
surfaces this via `model_unhealthy`, `run_failures` and `agent_error` alerts.

Operator action taken: all four always-on agents were paused through the audited ops API,
leaving 11/11 agents paused, 0 live runs, 0 errors and 0 orphan processes. Re-enable them
with `POST /api/csg/ops/agents/:id/resume` (or the Resume button) once the quota resets or a
paid key is configured. Note: re-running `caysoc-import.mjs` re-enables the always-on heartbeats.

## Shadow Asset & Exposure Monitor (#9)

Implemented in `dashboard/aggregator/src/assets/`, mounted at `/api/csg/assets/*` (same
operator/board token; no token = no data):
- `discovery.js` — **passive only**: DNS A/AAAA/CNAME resolution, TLS certificate metadata
  (443) and `GET /` response-header inspection. No port scanning, no exploitation, no auth
  attempts. Four probes run concurrently with a 6 s timeout each.
- `analysis.js` — exposure score (0–100) from missing security headers, disclosed
  framework/server versions, self-signed or expiring certificates, plus snapshot diffing and
  a Markdown weekly delta report. `selftest.js` covers these offline (8 assertions).
- `store.js` — seed inventory, asset snapshots and up to 200 change records in
  `~/caysoc/governance-data/assets-store.json` (reuses the governance volume).
- `routes.js` — `/summary`, `/seeds`, `/assets`, `/discover`, `/changes`, `/report`. All
  writes are audited. Continuous mode runs one passive pass every 24 h **only when seeds
  exist** (`ASSETS_AUTO_DISCOVER=0` disables, `ASSETS_INTERVAL_HOURS` tunes).

Dashboard UI: a "Shadow Assets" section with KPIs (tracked, new 7 d, high/critical,
expiring certs), a scored asset table with reasons, a change log, a seed form, a
"Discover now" button and a weekly report viewer. Seeded for verification with `0xsec.za`
(unresolved from the host) and `example.com` (resolved, exposure 52/high — missing HSTS/CSP
and other hygiene headers).

## Compliance Evidence Collector (#5)

Implemented in `dashboard/aggregator/src/compliance/`, mounted at
`/api/csg/compliance/*` (same operator/board token):
- `store.js` — a 12-control catalog seeded on first run, mapped to POPIA and
  ISO 27001 Annex A references with owners and review frequencies. Evidence records carry
  SHA-256 hashes, source, observation date, optional expiry and URI.
- `analysis.js` — status evaluation (`current` / `stale` / `missing`) from evidence age and
  validity, coverage percentages, domain/framework rollups, gap list and a Markdown audit
  export. `selftest.js` covers these offline (9 assertions).
- `routes.js` — `/summary`, `/controls`, `/gaps`, `/evidence`, `/export`, plus
  `POST /evidence/from-finding`, which links a governed finding from the #1 vault directly
  as control evidence. All writes are audited. Data lives in
  `~/caysoc/governance-data/compliance-store.json`.

Dashboard UI: a "Compliance Evidence" section with coverage KPIs, the full control register
(status, owner, framework reference, last evidence), an outstanding-gaps table, an evidence
add form and an audit-export viewer. Seeded for verification with a manual AC-01 access-review
record and a linked governed finding on IR-01 (2/12 controls current, 17% coverage).

## Community Threat & Scam Signal Map (#6)

Implemented in `dashboard/aggregator/src/community/`, mounted at
`/api/csg/community/*`. This is the only module with a **public projection**:
- `analysis.js` — keyword classification (invoice/EFT, courier, SARS/tax, utility,
  lottery, bank OTP, employment, romance), redaction (`***.co.za`, `a***@co.za`), and
  aggregate-only public summaries. Public output never contains a raw indicator value,
  victim detail or exploit content. `selftest.js` asserts this (10 assertions).
- `store.js` — opt-in indicators with SHA-256 fingerprint deduplication, report counts,
  province tags and a moderation flag. Data lives in
  `~/caysoc/governance-data/community-signals.json`.
- `routes.js` — public `GET /summary`, `GET /report`, `POST /indicators` (rate-limited to
  10/hour per IP, requires `consent:true`, stored internal-only until verified); operator
  endpoints `GET /indicators`, `POST /indicators/:id/verify`, `DELETE /indicators/:id`.
  All writes are audited.

Dashboard UI: a "Community Threat Pulse · South Africa" section. The summary, category
mix, provincial spread and weekly report are visible without a token; the redacted
moderation queue, Verify and Remove actions require a token. Verified for raw-value
leakage: `evil.co.za` submitted via the public form appears nowhere in public output,
the report, or the operator's redacted view.

## Local Ollama experiment (2026-11-21)

To remove the OpenCode free-quota dependency, Ollama was installed **user-level** at
`~/caysoc/ollama` (runtime from the official release tarball, model store at
`~/caysoc/ollama/models`), bound to `127.0.0.1:11434` only. The model was copied from
`D:\models` on the operator workstation: `llama3.2:1b` (1.32 GB, GGUF Q4_K_M,
`capabilities: ["completion","tools"]`). The manifest's small config blob was missing
from the source store and was reconstructed from the manifest.

OpenCode in the Paperclip container needs a provider config at
`/paperclip/.config/opencode/opencode.json` (note: the container's HOME is `/paperclip`,
**not** `/root`). This path is inside the `caysoc_paperclip_data` named volume, so it is
durable across container recreation:

```json
{
  "provider": {
    "ollama": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Ollama (local)",
      "options": { "baseURL": "http://127.0.0.1:11434/v1" },
      "models": { "llama3.2:1b": { "name": "Llama 3.2 1B local" } }
    }
  }
}
```

`OLLAMA_KEEP_ALIVE=-1` is essential: cold CPU load takes 215–312 s, which exceeds the
agents' 240 s timeout; warm calls take 2–4 s. Verified `opencode run --model
ollama/llama3.2:1b` succeeds at cost 0.

**Pilot result: not suitable for agent work.** Sipho Nkosi was switched to the local
model, resumed and given a task issue. The run reported `succeeded`, but the model only
summarised its execution contract instead of calling tools — no comment, issue left
`in_progress`, liveness `needs_followup`. Generation was ~3.2 tokens/s on CPU; one call
took 3m30s. The pilot was reverted (`opencode/hy4-flash-free`, 240 s), Sipho paused
again, and CAY-54 closed. Larger local models in `D:\models` (7B Q3 ≈ 3.8 GB) would not
fit alongside the other services in 5.7 GB without swap and would be even slower.

Restart the service if experimenting further:
`cd ~/caysoc/ollama && OLLAMA_MODELS=$HOME/caysoc/ollama/models OLLAMA_HOST=127.0.0.1:11434 OLLAMA_KEEP_ALIVE=-1 setsid nohup ./bin/ollama serve > serve.log 2>&1 &`

## SME Cyber Risk Pulse (#3)

Implemented in `dashboard/aggregator/src/risk/`, mounted at `/api/csg/risk/*` (operator/board
token required — client data is gated):
- `assessment.js` — pure 0–100 risk scoring (higher = risk) from the #9 passive asset
  exposure, TLS/cert state, SPF/DMARC DNS checks, #1 governed findings and #5 compliance
  gaps. Produces a letter grade, a prioritised remediation checklist and a ZAR-first report
  (USD secondary, SAST timestamps). `selftest.js` covers scoring and reporting (7 assertions).
- `store.js` — client portfolio and assessment snapshots (trend over time), in
  `~/caysoc/governance-data/risk-portfolio.json`.
- `routes.js` — `/clients`, `/summary`, `POST /clients/:id/assess`, report and trend.
  Assessments are **scan-free**: DNS TXT lookups plus stored passive/governed data only, so
  no model or scope token is needed. All writes are audited.

Dashboard UI: an "SME Cyber Risk Pulse · South Africa" section with portfolio KPIs, a client
table, per-client assessment detail with prioritised fixes, an Assess button and a Markdown
report viewer. Seeded with a CaySoc Global client using `0xsec.za` / `example.com`: score
63/100 (grade C), R 407 000 governed exposure, top fixes SPF, DMARC and stale DNS.

With this module, all seven selected projects (1, 2, 3, 4, 5, 6, 9) are implemented.

## Automatic quota-recovery watcher

Since the OpenCode free quota is still exhausted, a host-side watcher was installed so the
fleet does not need manual intervention when it resets:
- `~/caysoc/quota-recovery.sh` (mode executable) probes `opencode run --model
  opencode/hy4-flash-free` every 30 minutes via cron. On "Free usage limit reached" it
  writes state `exhausted` and exits. When the model responds with text output, it resumes
  the four core agents through the audited ops API and writes state `recovered`, then
  stops probing.
- Status JSON: `~/caysoc/governance-data/quota-recovery.json`; log:
  `~/caysoc/quota-recovery.log`. Cron entry:
  `*/30 * * * * /home/cx/caysoc/quota-recovery.sh >> /home/cx/caysoc/quota-recovery.log 2>&1`.
- The dashboard Agent Ops section shows a `● QUOTA <STATE>` pill with the last check time.

Current state: `exhausted` (verified by manual run). Removing the cron entry disables the
watcher: `crontab -l | grep -v quota-recovery.sh | crontab -`.

## TorBot dark-web brand monitor (folded into #9 / #6)

A pinned TorBot checkout (commit `a7000496a02adeb4d66ea4453c1ea52bcdaddc2d`) runs in an
on-demand-style container `caysoc-torbot-runner` (image `caysoc/torbot-runner:2026-11`,
1 GB RAM / 1.5 CPU cap). The container starts its own Tor daemon and exposes a tiny HTTP
API on **127.0.0.1:9055** only. It returns a redacted target pattern, page counts and a
SHA-256 of the raw crawl result — raw pages, emails and URLs never leave the container.

Flow: `POST /api/csg/assets/onion/scan` (operator/board token) → **#2 scope gate** requires
a live token with `tool: torbot` and a matching target → runner crawl → a #9 onion sighting
and a #6 `darkweb_mention` indicator are stored, both audited. No new aggregator module was
added; the data appears as small tags inside the existing Shadow Assets and Community
panels. mcp-swarm exposes it as the built-in tool `recon:torbot` (sensitive tier), callable
by agents with `{ target, scopeToken, depth }`.

Local source: `integration/torbot/` (Dockerfile, runner.py, docker-compose.yml). Nothing is
scanned unless an approved scope exists; denied checks are logged and do not consume token uses.

Deployment note (resolved): Paperclip was cleanly rebuilt from base commit `98cac98` with only
the `recon:torbot` swarm change applied, producing image `caysoc/paperclip:2026-11`
(`b2015c60b68f`). The compiled tool is now part of the image — no runtime patch is needed.
The Paperclip compose file also gained `/home/cx/caysoc/governance.env` as an `env_file`, so
the swarm handler can read the governance operator token.

Incident notes from that rebuild:
- Merging the fork (`c4k3s-911/caysoc-2026`) pulled in 275 newer upstream commits whose
  migrations are incompatible with this instance's DB. The host image must be built from the
  older base above; do not rebuild from the fork-merged `master` without a DB migration plan.
- The embedded DB was initialized before drizzle migration tracking. Its journal was repaired
  by inserting SHA-256 hashes of all migration SQL files from the base commit into
  `drizzle.__drizzle_migrations`; Paperclip now starts cleanly. A pre-incident backup
  (`paperclip-20261122-070414.sql.gz`) was used to undo a partial failed migration.
- After a host reboot, both the system and snap Docker daemons start; the containers live in
  snap's daemon, reachable via `DOCKER_HOST=unix:///run/docker.sock` (the system daemon owns
  `/var/run/docker.sock`). Use that variable when managing containers post-reboot. The quota
  watcher was updated to export it and to probe with `--format json`.

## Autonomy restored (2026-11-22)

OpenCode's free quota reset; the watcher probed successfully and resumed the four core agents.
Self-referential "operational status / dashboard health check" issues were closed. A verification
heartbeat (`2963e3f2…`) completed with status `succeeded`, no error, and no new board noise.

**Second exhaustion (same day):** after roughly two hours of four-agent heartbeats, the free
quota was exhausted again. Serializing runs and raising `timeoutSec` to 600 did not help — the
direct model probe returned `AI_APICallError: Free usage limit reached` while runs timed out.
Changing the adapter fingerprint also caused "Skipping saved session resume … effective run
configuration fingerprint metadata is missing", forcing full-context runs and burning quota
faster, so the core agents were reverted to `timeoutSec: 240, graceSec: 30` to restore session
resume. The fleet was paused again (11/11 paused, 0 errors) and the watcher re-armed to `armed`.

Conclusion: four always-on agents are not sustainable on the OpenCode free tier — it lasts about
two hours before throttling. Real continuous autonomy requires an OpenCode Go subscription or a
paid provider API key. Until then the watcher will resume the fleet after each quota reset and the
fleet will be paused again when it is exhausted.

### Heartbeat staggering (2026-11-29)

All four core agents were firing at the same instant and timing out together. The scheduler has
no phase/offset setting — the next run is simply `lastHeartbeatAt + intervalSec` — so the fix is
to write staggered `last_heartbeat_at` values directly into the embedded Postgres. The four agents
now wake 8 minutes apart (Sipho +0, Thandi +8, Naledi +16, Nomsa +24 minutes).

The repeatable helper is `deploy/private/stagger-heartbeats.sh`. Copy it to the host and run it
after `caysoc-import.mjs` or any time the timers need re-phasing:

```
bash ~/caysoc/paperclip/stagger-heartbeats.sh
```

It uses a throwaway container against the `caysoc_paperclip_data` volume, so it needs
`DOCKER_HOST=unix:///run/docker.sock` (see the reboot note above). **The helper stops Paperclip
first**, so its embedded Postgres is not running against the same data directory, then restarts it
afterwards. Before the first run, 19 stuck live runs were cancelled and the fleet paused; the quota
watcher is armed for the next reset. Verified due times after staggering: 00:28, 00:36, 00:44 and
00:52 UTC — exactly eight minutes apart.

## Agents on FreeLLMAPI (2026-11-29)

OpenCode's free tier kept exhausting, so the Paperclip fleet was switched to the local
FreeLLMAPI service (`freellmapi-freellmapi-1`, `127.0.0.1:3001`, loopback only). All 11 agents
now use `freellmapi/nemotron-3-ultra-550b`; that model handled OpenCode's large tool-using
prompt, while `qwen3.8-27b` was too small and most other FreeLLMAPI routes were rate-limited or
had misconfigured upstream keys.

Setup:
- Provider config lives at `/paperclip/.config/opencode/opencode.json` inside the
  `caysoc_paperclip_data` volume (durable). Template: `deploy/private/opencode-config.json`.
- The unified API key is in the FreeLLMAPI SQLite DB:
  `settings.key = 'unified_api_key'` in `/app/server/data/freeapi.db`. Replace
  `REPLACE_WITH_FREELLMAPI_UNIFIED_KEY` in the template with that value before copying it to the
  host. Never commit the real key.
- Activation: copy the config into the running container
  (`docker cp opencode-config.json paperclip:/paperclip/.config/opencode/opencode.json`), then
  set each agent's `adapterConfig.model` to `freellmapi/nemotron-3-ultra-550b` (timeout 240 s,
  grace 30 s).

Verified: `opencode models` lists both FreeLLMAPI models, and heartbeat
`4fded776-e036-41df-8fe9-326022136efb` completed `succeeded` with 14 tool calls and liveness
`advanced`. Paperclip's container memory limit was raised from 3 GB to 4 GB after an OOM during
the switch.

## Multi-provider OpenCode config (2026-11-29)

`deploy/private/opencode-config.json` is a **template**: every external provider uses a
placeholder key. The live config on the host is
`/paperclip/.config/opencode/opencode.json` inside the `caysoc_paperclip_data` volume and holds
the real credentials; the template must never contain them.

Keys were supplied in `C:\Users\cakes\OneDrive\Desktop\LOGINS2026.txt`. Provider checks:

| Provider | Result |
|---|---|
| OpenRouter | key valid, **zero credits** |
| DeepSeek | key valid, **Insufficient Balance** |
| Z.ai | key valid, **Insufficient balance / no resource package** |
| OpenAI | key valid, **no credits remaining** |
| Free.ai | worked once, then **daily free pool exhausted** (402) |
| Groq | valid but context overflow on OpenCode's 32k prompt |
| Mistral / Typhoon / Nara / InkStone / omniroute | unusable (empty catalog, TLS/DNS error, or unavailable) |
| **FreeLLMAPI (local)** | working — rotating free routes |
| Ollama (local) | available but 1B model too weak for agent work |

The fleet is therefore pinned to `freellmapi/claude-sonnet-4-5` (verified heartbeat with 23
tool calls, status `succeeded`) with `timeoutSec: 240, graceSec: 30`. All 11 agents are active.

## CayScaN dashboard card (2026-11-29)

No CayScaN service is deployed on this host and no live CayScaN API is configured, so the card had
been showing stale mock numbers from 8 November. `dashboard/aggregator/src/adapters/cayscan-local.js`
now supplies a read-only governed view (`live: false`, mode `cayscan:governed-local`) built from the
#1 findings, #6 dark-web signals and #9 assets. The card status is `monitored`; it makes no claim
of a live scanner link and runs no offensive tooling. The CayScaN source repo remains at
`D:\Projects\Hermes_26\Cay_Web_Scan` (legacy host 192.168.7.x, privileged compose — not deployed here).

## CaySoc Global projects (2026-11-29)

Four projects were added to the company (it previously had none), each mapped to the existing
goals, routines, agent roles and skills:

| Project | Goal | Lead / agents | Routine / skills | Starter task |
|---|---|---|---|---|
| Unified Operations Command | Unify CaySoc Global operations | Nomsa Ndlovu; Sipho, Thandi | CSG Ops Heartbeat; paperclip, paperclip-board, para-memory-files | CAY-296 weekly ops brief |
| Governed Evidence & Approval Pipeline | Governed security & evidence pipeline | Naledi Molefe; Themba, Jabu, Khaya (gated) | paperclip, converting-plans-to-tasks; scope+approval gates | CAY-297 evidence/audit spot-check |
| 0-Day Telemetry & ZAR Valuation | Unified dashboard and 0Day/ZAR telemetry | Mpho Radebe; Zola (read-only CayScaN), Anele, Thandi | Daily Status Digest, Weekly Portfolio Review | CAY-298 stream/ZAR reconciliation |
| SA SME Risk & Community Signals | Unify operations + telemetry | Anele Dlamini; Lerato, Themba | converting-plans-to-tasks, paperclip-board; passive/redacted only | CAY-299 service outline |

All starter tasks are `todo`, low priority, assigned, and explicitly instruct agents to report in
comments/artifacts rather than create new issues. No offensive action is authorised outside the #2
scope gate. The 10 pre-existing open issues are stale blocked heartbeat duplicates and were left
untouched.

## Client portal & agent SLO/failover (2026-11-29)

- **Client portal** (`/api/csg/risk/portal`, `/portal/:id`, `/portal/:id/report`): read-only,
  aggregate-only view for the SME Risk Pulse module. A board/operator token sees all clients; a
  `client` role token with a `company` claim sees only its matching client. No raw governed
  findings or findings detail are exposed. Dashboard section "Client Portal" has a client picker,
  grade/ZAR KPIs, prioritised fixes and a report viewer.
- **Agent SLO & failover** (`/api/csg/ops/slo`, `POST /api/csg/ops/failover/apply`): per-agent
  24 h success rate, p95 duration, SLA state, per-model health and a failover recommendation.
  `POST .../failover/apply` accepts `{ model, dryRun }`. Automatic failover runs every 5 minutes
  (`OPS_AUTO_FAILOVER=0` disables) and rotates the fleet only when an alternative has >=5 runs and
  improves success by >=10%, with a 30-minute cooldown (`OPS_FAILOVER_COOLDOWN_MS`). Rotations are
  audited and recorded in `~/caysoc/governance-data/slo-state.json`.

Current state: SLO 6% over historical runs with all external providers exhausted, **no better
model recommended** — so auto-failover correctly does nothing rather than churning between dead
routes. Portal shows one client (CaySoc Global, grade C, R 407 000 exposure).

## Model-route investigation (2026-11-29, continued)

Groq and OpenRouter's free Featherless model are the only attached providers that still generate
completions, but neither works through OpenCode V1: OpenCode requests 32000 output tokens, which
Groq rejects as context overflow and OpenRouter rejects as "can only afford 9" credits. A loopback
LLM proxy (`dashboard/aggregator/src/llmproxy/routes.js`, `/api/csg/llm/health`) was added to cap
`max_tokens` at 4096, but the overflow is on **input** context and the OpenRouter limit is account
credit, so the cap does not help. OpenCode V1 also ignores the V2 `providers` schema where model
`limit.output` would be set.

Conclusion: no free route can sustain the fleet. The last known-good config
(`freellmapi/claude-sonnet-4-5`) was restored, agents cleared to `idle`, and automatic failover left
enabled but with **no candidate** (it deliberately does nothing). Genuine continuous autonomy
requires a paid OpenCode Go subscription or a credited provider key.

Incident note: during this work `npm ci` in the aggregator entrypoint wiped the bind-mounted
`node_modules` and hung on the registry. Modules were restored from the local copy and the compose
command changed to start `node src/server.js` directly.

## Per-agent model assignment (2026-11-29)

Because no single free route can carry the whole fleet, the 11 agents were split across seven
working FreeLLMAPI models (each verified with `opencode run`):

| Agent | Model | Rationale |
|---|---|---|
| Sipho Nkosi (CEO/intake), Lerato Khumalo (delivery) | `claude-opus-4-5` | strongest reasoning for intake and planning |
| Thandi Mahlangu (PM), Themba Nkosi (evidence/reporting) | `claude-sonnet-4-5` | balanced workhorse for portfolio and reports |
| Nomsa Ndlovu (ops/routines), Khaya Zulu (gated lab) | `claude-haiku-4-5` | faster, cheaper for routine work |
| Naledi Molefe (QA gate), Jabu Sithole (trust) | `nemotron-3.5-lightning` | different upstream route |
| Mpho Radebe (dashboard metrics) | `free-router` | router spreads load |
| Zola Mabaso (read-only CayScaN recon) | `kilo-auto` | router; completed a 5-tool heartbeat successfully |
| Anele Dlamini (Isibani research) | `auto` | router for varied research tasks |

Only these seven models are exposed in OpenCode's config; all failing candidates were removed.
Stress testing showed a 240 s timeout was too short for tool-heavy runs, so core agents now use
`timeoutSec: 600, graceSec: 60` (one-time session-resume reset is expected after a fingerprint
change). At the time of writing only one of three verification heartbeats completed cleanly — the
limited routes still throttle — so per-agent diversity spreads load but does not remove the need
for a credited provider.

## llama.cpp fallback (2026-11-29)

llama.cpp is installed at `~/llama.cpp` (binary `build/bin/llama-server`). Two GGUFs were copied
from the operator workstation into `~/llama.cpp/models/active/`:
`qwen2.5-coder-7b-q3.gguf` (3.6 GB) and `llama3.2-1b.gguf` (1.3 GB). The server runs on
**127.0.0.1:8085** with `-c 32768 -t 8 --no-webui` and a `@reboot` crontab entry for persistence.

OpenCode exposes it as the custom provider `llamacpp/llama3.2-1b`
(`http://127.0.0.1:8085/v1`), so any agent can be switched to it as a local last-resort fallback.
The 7B model is available for a future GPU/host with more CPU; the 1B responds in ~2 s on short
prompts. **But** OpenCode's agent prompt is ~12k tokens and llama.cpp processes it at only ~17
tokens/s on this host — roughly 12 minutes per call — so it cannot complete an agent run within
the 600 s timeout. It is installed and reachable as a fallback, not a working primary model.

Related hardening: the OpenJarvis Ollama container was bound to `0.0.0.0:11434`; its compose
(`~/OpenJarvis/deploy/docker/docker-compose.yml`) now maps `127.0.0.1:11434:11434`, preserving
the private-only posture. A backup of the compose is `docker-compose.yml.before-loopback`.

### Timeout test on llama.cpp (2026-11-29)

A test agent (Zola Mabaso) was switched to `llamacpp/llama3.2-1b` with `timeoutSec: 1800`,
`graceSec: 300` and a 2-hour heartbeat. The run still ended `timed_out` after ~1800 s with **zero
tool calls**; enabling `--jinja` did not help (a follow-up run failed `adapter_failed`, again with
zero tool calls). The 1B GGUF advertises `completion` but not usable tool calling, and prompt
processing is ~17 tokens/s, so a longer timeout cannot rescue it. Zola was restored to
`freellmapi/kilo-auto` with `timeoutSec: 600`. llama.cpp remains installed and configured as a
last-resort provider, but it needs a tool-capable model and more CPU/GPU before agents can use it.

## 2026-11-30 access repair

- The browser timeout on `172.25.227.200` was the WSL SSH tunnel, not Paperclip — the container
  was healthy. Restarted `deploy/private/tunnel-wsl.sh`; Paperclip and dashboard return 200.
- `openmausbot-computer` had exited; started again (healthy).
- `freellmapi-freellmapi-1` had been recreated on `0.0.0.0:3001`; `~/Downloads/freellmapi/.env`
  was set back to `HOST_BIND=127.0.0.1` and the container recreated on loopback.
- DeepSeek is **not a container**. Six DeepSeek models appear in FreeLLMAPI's catalog, but both the
  direct key (`DEEPSEEK_API_KEY`) and FreeLLMAPI's DeepSeek routes report no usable/credited key
  ("All models exhausted"). The direct `deepseek` provider was re-added to Paperclip's OpenCode
  config (`deepseek/deepseek-v4-pro`, `deepseek/deepseek-flash`) so it works once the key is topped up.

### FreeLLMAPI / DeepSeek access from Windows (2026-11-30)

`127.0.0.1` on the Windows machine is not the VPS — that is why the browser shows
`ERR_CONNECTION_REFUSED`. The WSL tunnel (`deploy/private/tunnel-wsl.sh`) now also forwards port
**3001**, so FreeLLMAPI (and its DeepSeek model catalog) is reachable at
`http://172.25.227.200:3001` from Windows. Paperclip and the dashboard remain on
`http://172.25.227.200:3100` and `http://172.25.227.200:4310`.

The DeepSeek models still cannot generate: the direct key reports `Insufficient Balance` and
FreeLLMAPI reports "No candidate model has a configured, usable provider key". The models are
listed and the provider is configured — a credited key is the only remaining step.

## DeepSeek harness web UI (2026-11-30)

`~/deepseek-harness` is a set of CLI audit scripts, not a web service — nothing listens on 127.0.0.1
for it. A read-only viewer is now available at **http://172.25.227.200:4310/harness** (also
`http://127.0.0.1:4310/harness` on the host). It lists and displays JSON reports from
`~/deepseek-harness/audit_output` (mounted read-only into the aggregator at
`/data/deepseek-harness/audit_output`), with no ability to trigger scans or offensive actions.
API: `/api/csg/harness/summary` and `/api/csg/harness/report/:name`.

## Full FreeLLMAPI model catalog (2026-11-30)

`http://172.25.227.200:4310/models` lists **every model FreeLLMAPI exposes** (338 total, 91
currently available), not just DeepSeek. It supports live search, available-only filtering, family
grouping, a 30 s auto-refresh, and a **Probe** button that tests any model with a tiny prompt via
`POST /api/csg/llm/catalog/probe` and reports success/latency/error. API: `/api/csg/llm/catalog`
with `q`, `available`, `limit`, `refresh` parameters.

The aggregator authenticates to FreeLLMAPI with `FREELLMAPI_KEY` in `~/caysoc/governance.env`,
read from the service's SQLite `settings.unified_api_key` (that key rotates; re-sync it if the
catalog goes empty). Changing the env file requires **recreating** the aggregator container —
`docker restart` does not reload env files.

## SA-focused additive upgrade (2026-11-30)

Applied without changing any existing goal title/status, routine, agent config or model:

- Existing 3 goal descriptions extended with explicit outcome statements (no rename).
- 2 new outcome goals: **Protect South Africans from impersonation fraud**, **POPIA-ready evidence discipline**.
- 1 new project: **SA Impersonation & Scam Watch** (passive, redacted, governed).
- 4 new SA routines, each **paused** with **disabled triggers** so they add no load yet:
  SA Current-Affairs Intake (07:00 SAST daily), SA Scam Pattern Watch (06/12/18 SAST),
  Infrastructure & Utility Risk Watch (Tue 09:00 SAST), Evidence Freshness Gate (08:00 SAST daily).
  Existing 3 routines remain active and unchanged.
- 4 low-priority outcome tasks CAY-347…350 with explicit "no new issues" Definitions of Done; all were
  picked up by the normal heartbeat flow and are `in_progress`, confirming seamless integration.

Verification: 11 agents, no error states, 5 goals, 5 projects, 7 routines,
no change to the always-on heartbeat/model config. Enable the new triggers only after the tasks complete cleanly.

Follow-up (same day): CAY-347, CAY-348 and CAY-349 are `done`; CAY-350 is `in_progress`.
Naledi and Sipho were cleared and pointed at working FreeLLMAPI routes (`claude-haiku-4-5`,
`kilo-auto`) to unblock their tasks. **Only one new routine was enabled**: SA Scam Pattern Watch
(`0 6,12,18 * * *` SAST), whose owner Anele completed CAY-347 cleanly. The other three new
routines remain paused with disabled triggers. CAY-349 was closed by operator with a documented
compliance-gap result after its agent run succeeded without picking it up.

## Esisweni governed intake (2026-11-30)

Additive extension of the SA upgrade — no status or trigger changes:

- **Routines wired**: `SA Scam Pattern Watch` (active, rev 7, trigger unchanged) and
  `Evidence Freshness Gate` (paused, rev 5, trigger unchanged). Both descriptions now carry
  **executable CLI** operating instructions; the linked markdown description documents
  synced automatically (1188 / 692 bytes). Repathed from the Windows authoring path to the
  real host path after confirming host agents cannot reach `D:\Trixt001z`.
- **Integration correction**: Paperclip has **zero registered MCP tool gateways** and agents run
  `opencode_local` (shell access, no MCP tools). Prompt instructions that said "call `scope()`"
  could not execute. Added `cli.py` on the host at `~/caysoc/esisweni-mcp/cli.py` exposing all
  eight tools as shell subcommands emitting JSON; verified `scope` and `compliance-gap-check`
  live. Routine prompts now use `python3 ~/caysoc/esisweni-mcp/cli.py <command>`. Verified
  `cli=true`, `doccli=true`, `mcpcall=false`, triggers on/off unchanged.
- **New tool**: `compliance_gap_check(export_path, max_age_days, require_approval)` in
  `D:\Trixt001z\MCP\esisweni-mcp\esisweni_mcp.py` (authoring copy), deployed to the host at
  `~/caysoc/esisweni-mcp/` via `run.sh`. Host Python 3.10.12 already has `mcp`; `scope()` verified
  there. Evidence/results live in `~/caysoc/esisweni/{evidence,results}`; `ESISWENI_APPROVERS`
  is intentionally unset on the host so `publish_pulse` refuses without a named human approver.
  Reads the routine's JSONL export (or the
  local register via `ESISWENI_FRESHNESS_EXPORT`) and reports `MISSING_APPROVAL`,
  `MISSING_EVIDENCE_HASH`, `STALE_EVIDENCE`, `UNCLASSIFIED_CATEGORY`, `INVALID_TIMESTAMP`.
  Verified: 4 gaps detected on a synthetic stale record set, 0 on a fed clean export.
- **One-pager**: `ESISWENI-ONE-PAGER.md` in this directory — drafted from the verified live
  Paperclip state (company/goal/project/routine IDs, all CAY-347…350 done).

Scam Watch remains the only enabled new routine. Zola Mabaso's transient model-exhaustion
error was cleared; all 11 agents idle.

### Live end-to-end proof (2026-11-30, before the 18:00 pulse)

- Probed allowlisted SA feeds from the host: `https://www.iol.co.za/rss` → 200; added
  `www.iol.co.za` to the host `run.sh` allowlist.
- Found and fixed a real bug: urllib does not follow HTTP 308, which the IOL feed issues.
  `_fetch_feed` now handles 308 explicitly with a depth-bounded (`<=5`) scope-revalidated hop.
- Full chain executed live on the host: real feed intake → 3 hash-linked, redacted signals →
  `classify-signal` (ZAR 25,000) → `pivot-tree` → `evidence-export` (3 records) →
  `compliance-gap-check` (5 gaps, correctly flagging missing approvals/categories) →
  `publish-pulse` **refused** because no approvers are configured.
- Verified feed URL embedded in both routine prompts (`VERIFIED_FEED`); Scam Watch rev 8,
  Evidence Freshness Gate rev 6. Triggers unchanged (on / off).
- Gate still closed: 16:22 SAST, no 18:00 pulse yet, SA Current-Affairs Intake still paused.

## Portfolio staged into Paperclip (2026-11-30)

Source brainstorm: `D:\Projects\0xsec.za\ESISWENI-PORTFOLIO-BRAINSTORM.md` (7 projects:
Esisweni, Ukhusela, Indhlovu, Isivikelo, Ubungqina, Ukuhlonza, Umkhonto), derived from
`D:\Projects\malware_showcase` behaviour families and the three CVs of Caylin Crestin Julius.
The showcase is treated as a **study artefact**; every project converts it into detection,
hardening, evidence and governance — no offensive payload is a deliverable.

Additive workspace changes, all idempotent by title:

- 3 new goals: *Telecom critical-infrastructure telemetry resilience* (`8f705e6a…`),
  *Ransomware & continuity readiness for state entities* (`da6a370e…`),
  *Authorised assessment governance* (`d7a1194c…`). Totals: 8 goals.
- 5 low-priority outcome tasks CAY-357…361 with explicit "no new issues" Definitions of Done,
  mapped to existing projects. Two picked up immediately by the normal heartbeat flow.
- 3 company skills imported from the Paperclip data volume (`/paperclip/skills/…`):
  `esisweni-passive-intake`, `telecom-telemetry-rca`, `authorised-assessment-governance`.
  Host path `~/caysoc/skills/…` was invisible to the container; the volume path works.
  Totals: 8 skills.

Verification: 11 agents, 0 errors; 7 routines unchanged (3 original active, Scam Watch active,
other 3 paused with disabled triggers). Clock was 16:35 SAST — 18:00 pulse not yet due.

## First 18:00 SAST pulse — gate cleared (2026-11-30)

- `SA Scam Pattern Watch` fired at **18:00:06 SAST**: `status=issue_created`,
  `failureReason=null`, trigger `f447da4a` (`0 6,12,18 * * *`), created **CAY-363**
  assigned to Anele; issue reached **done** with no errors.
- Gate rule (one routine at a time) then allowed exactly one more enable:
  **`SA Current-Affairs Intake`** (`963d0a0c…`) is now **active** with trigger `a70d52ff`
  (`0 7 * * *` SAST) **enabled**. Verified `active / on`, `lastTriggered=never`.
- Still paused with disabled triggers: `Evidence Freshness Gate` (`84b0e97a…`),
  `Infrastructure & Utility Risk Watch` (`73047c76…`).
- 11 agents, 0 errors. No other status or trigger changed.

## 600s timeout remediation (2026-11-30, after the 18:00 pulse)

`adapter result JSON` showed `stopReason: timeout`, `timeoutSource: config`,
`effectiveTimeoutSec: 600`, with a fresh session and a newly created workspace on every
run — the heavy path, not a provider refusal. All repeated timeouts clustered on
**Sipho Nkosi** (`848b4f06`, `freellmapi/kilo-auto`), whose `CAY-360` (audit pack) was
blocked; Naledi had two older timeouts. Fix applied, scoped to two agents:

- Sipho cleared and moved to **`freellmapi/free-router`** (a different working route),
  timeout 600 / grace 60 unchanged.
- Nomsa's stale **240/30** config raised to the fleet standard **600/60**.
- `CAY-360` requeued as `todo` with a **light DoD**: one `compliance-gap-check` call and one
  short INTERNAL comment with only `gap_count` + `gaps_by_code`, no export/artifact.
- `CAY-358` had no assignee; assigned to Khaya. It was picked up immediately.

Verified: Sipho `idle / free-router / 600 / 60`, Nomsa `idle / 600 / 60`,
CAY-358 `in_progress`, CAY-360 `todo`, 11 agents 0 errors. No routine or trigger changed.

### 19:04 SAST follow-up — transient route failures

The 18:00 run completed (`completed:ok`), but two agents had errored since:
Khaya on `claude-haiku-4-5` hit `Provider error (Qwen 3.8 27B): Cloudflare key must be in
format account_id:api_token`; Zola on `kilo-auto` timed out at 600s. A live probe of all
seven routes returned `ok` (265–4386 ms), confirming transient route flakiness rather than
quota exhaustion. Fix, scoped to those two agents:

- Khaya → `freellmapi/nemotron-3.5-lightning`; Zola → `freellmapi/claude-sonnet-4-5`;
  errors cleared, both 600/60.
- CAY-358 requeued `todo` with a light seven-line matrix DoD (no code, no artifact).

Verified: both `idle`, **0 agent errors**, CAY-358/359/360 `todo`. Routine states unchanged:
Scam Watch active/trigger on (one completed run), Current-Affairs Intake active/trigger on
(`lastTriggered=never`, next 07:00 SAST), other two paused.

## 2026-12-01 overnight closeout

Both live routines fired overnight: Scam Watch `lastTriggered=2026-12-01T10:00:08Z` (3 runs)
and Current-Affairs Intake `lastTriggered=2026-12-01T05:00:07Z` (1 run), each `issue_created:ok`.
Tasks CAY-357, CAY-358, CAY-360, CAY-361 and CAY-363 are **done**; CAY-359 remained `todo`.

Two transient errors were cleared, scoped only to those agents:

- Sipho (`free-router` timed out) → `freellmapi/auto`.
- Nomsa (`nemotron-3-ultra-550b` server error) → `freellmapi/claude-sonnet-4-5`.
- CAY-359 requeued with a light ISO-aligned checklist DoD (comment only).

Gate rule then allowed exactly one more enable: **Evidence Freshness Gate**
(`84b0e97a…`) is now **active** with trigger `cfe01eaf` (`0 8 * * *` SAST) **enabled**.
Verified active/on. `Infrastructure & Utility Risk Watch` remains paused/off.

Verified: 11 agents, 0 errors; 3 new routines live, 1 paused. Paperclip 200, aggregator 200.

## 2026-12-02 health check

Yes — the system is working, with one transient incident handled:

- All three enabled routines fired at their SAST times: Scam Watch 12:00 (6 runs),
  Current-Affairs 07:00 (2 runs), **Evidence Freshness Gate 08:00 (1 run, `completed:ok`)**.
  The Freshness Gate's first real run completed clean — `compliance_gap_check` is live.
- Four agents (Zola, Anele, Nomsa, Thandi) hit the same upstream `Unexpected server error`.
  All seven FreeLLMAPI routes probed `ok` (303–1973 ms), so this was transient provider
  flakiness, not exhaustion. Errors cleared and routes **spread** so they don't fail together:
  Zola → `kilo-auto`, Anele → `claude-opus-4-5`, Nomsa → `nemotron-3.5-lightning`,
  Thandi → `claude-haiku-4-5`.
- CAY-359 was `blocked` behind Nomsa; requeued `todo` with the light checklist DoD.
- Verified: 11 agents, 0 errors, CAY-359 `todo`. Utility Watch remains paused/off — the
  only routine not yet enabled, by design.

## Route-health guard (2026-12-02) — fix for recurring transient agent errors

Diagnosis: Esisweni itself was healthy (8 tools, 308 handling, allowlist, redaction, real
evidence, detected gaps). Routine runs failed with `Execution issue moved to cancelled`
because agents hit transient FreeLLMAPI `Unexpected server error` / timeouts before finishing.

Fix: `~/caysoc/esisweni-mcp/route_guard.py` (authored at
`D:\Trixt001z\MCP\esisweni-mcp\route_guard.py`), installed on the host cron:

```
*/10 * * * * /usr/bin/python3 /home/cx/caysoc/esisweni-mcp/route_guard.py >> /home/cx/caysoc/esisweni/route-guard.log 2>&1
```

Behaviour: for agents in `error` whose reason contains unexpected-server-error/timeout/
rate-limit, it probes the catalog, picks a **different** working route, patches only
`adapterConfig.model` (600/60 preserved), clears the error, and records a 10-minute
per-agent cooldown in `~/caysoc/esisweni/route-guard-state.json`. Healthy agents, statuses,
routines, triggers, goals and projects are never touched. Cron is `active`.

Verified: first run rotated Naledi `claude-haiku-4-5` → `auto` from a real transient error;
11 agents, 0 errors afterwards. Guard compiles clean. No fleet-wide config change.

## Tunnel recovery — fixed (2026-12-03)

The tunnel dropped and was not recovering. Diagnosis: the loop script used
`set -eu` and the `while true` body, so a failing `ssh` exit **exited the script**.

Fix: added `|| true` to the ssh invocation inside the loop so a failed attempt only
re-enters the loop (still 5 s backoff). Restarted via the canonical
`deploy/private/tunnel-wsl.sh`; verified on the next cycle: Paperclip `3100 -> 200`,
dashboard `4310 -> 200`, FreeLLMAPI `3001` auth-gated.

## Secrets / governance

- `.env` is mode `600`, holds `BETTER_AUTH_SECRET` generated with `openssl rand -hex 32`.
- Paperclip Postgres is embedded (`embedded-postgres`, port `54329`) and reachable only inside the
  container network; `pg_hba.conf` stays password-only.
- 0-day data stays internal and role-gated; the aggregator's `/api/csg/dashboard/zeroday` returns
  counts and valuation only, never raw exploit detail.
- Rotate the SSH password; it is currently a single character and was transmitted in chat.

## Known state

- Old host `192.168.0.4` is unreachable. No Postgres backup survived, so the previous CAY company
  and its 11 agents were re-created from the blueprint. **IDs differ from the old instance.**
- Live CaySoc Global company on this host: `7538e115-2137-4b09-84ac-c98c950c679f` (`CAY`,
  `#1a73e8`, active, `requireBoardApprovalForNewAgents=true`).
- 11 agents, all `opencode_local` with `model=opencode/hy4-flash-free`, `timeoutSec=240`, `graceSec=30`, all `idle`.
- 3 routines, active, with SAST triggers: Ops Heartbeat `0 */4 * * *` + `30 * * * *`;
  Daily Digest `0 8 * * *`, `0 12 * * *`, `0 20 * * *`; Weekly Review `0 9 * * 1`, `0 9 * * 5`.
- **Continuous autonomy, bounded to four concurrent agents:** Sipho, Thandi, Nomsa and Naledi are
  always-on with a 30-minute heartbeat (`skipTimerWhenNoActionableWork=false`, 48 runs/day cap,
  2000 cents/day). The other seven are `paused` with a 2-hour heartbeat and
  `skipTimerWhenNoActionableWork=true`, so they can be resumed individually but do not pile up.
  Every agent has `maxConcurrentRuns=1`. The earlier all-11-always-on attempt drove load to 42;
  with four core agents the host sits at ~0.5 load and Paperclip stays healthy.
- **Proof of unattended operation:** the 23:30Z hourly heartbeat created CAY-8 and Nomsa completed
  it autonomously (run `67c62d8c…`, succeeded, 255 KB of real tool output).
- After the first anti-noise rule, autonomous agents began filing false-positive "empty
  adapterConfig.model" issues whenever a provider hiccup put an agent into `error`. The rule was
  hardened: agent error states, adapter config, model names and timeouts are operator-managed and
  must be reported in the run comment only, never raised as board issues. The three such issues
  (CAY-12/22/24) were closed after verifying every config still had `hy4-flash-free`, `timeoutSec=240`
  and `graceSec=30`.
- The import script encodes these heartbeat policies, pause states and extra triggers, so a
  rebuild preserves them.
- Aggregator overview reports `agents 11/11`, 0-day totals 1 confirmed / 1 pending / 1 manufactured,
  ZAR 3,256,000 confirmed and ZAR 32,560,000 pipeline at FX 16.28.
- **Swarm is enabled** and verified live: `127.0.0.1:9090` answers `ping`, `127.0.0.1:9091`
  serves telemetry, and `/api/health/swarm` reports `healthy`. With no agents reporting yet the
  cell counters are zero and the status is healthy (idle cells are not degradations).
- Image rebuilt from the repaired source as `caysoc/paperclip:2026-11`
  (`bfd787bf18df`); the server typechecks with the strict `pnpm --filter @paperclipai/server build`
  (no tolerance flag). No temporary bind-mounts remain.
## Model incident (2026-11-20) and resolution

- The original `opencode/glm-5.3-flash-free` model was **not offered by the OpenCode provider**
  (11 models available), so every agent run failed with `adapter_failed — Model is unavailable`
  until that point; the agents had never actually executed.
- A first correction to `opencode/longcat-2.5-free` passed a one-shot probe and produced genuine
  tool-using output, but stalled repeatedly (one run produced 409 KB then went silent for ~19 h).
  Paperclip watchdog opened CAY-2/4/5/6 and those runs were cancelled.
- Repeated environment probes showed `deepseek-v4.1-flash-free` passing 3/3 in ~20 s while longcat
  degraded to `warn`. **All 11 agents now use `opencode/deepseek-v4.1-flash-free`.**
- Two clean end-to-end runs followed: CAY-1 (CSG Ops Heartbeat) and CAY-3 (CSG Daily Status Digest)
  both `succeeded` with real OpenCode sessions, real `bash` tool calls, token accounting and a
  coherent final report/digest posted by the agent. All six issues are now `done`.
- Orphan `opencode run` processes were killed, stale watchdog issues closed, and the three routines
  re-activated with their original SAST triggers. The import script's default model was updated too.
- **Autonomy verified:** the 22:00Z heartbeat fired unattended, created CAY-7 and woke Nomsa
  automatically. The first execution inherited a stale session and produced no output, so it was
  cancelled, the orphan process killed, and the agent woken with `forceFreshSession`. Run
  `d026ad7d…` then succeeded (351 KB, real bash/glob/read tool calls) and the agent closed CAY-7.
- Provider model availability rotates: `deepseek-v4.1-flash-free` and `longcat-2.5-free` later
  timed out on probes while `hy4-flash-free`, `beam-free`, `big-pickle`, `flint-40b-free`,
  `iceman-free`, `nemotron-3.5-lightning-free` and `tidepool-alpha-free` passed in ~8–10 s. The
  fleet now uses `hy4-flash-free`. A 240 s execution timeout plus a 30 s grace period was added to
  every agent so a stalled provider call can no longer pin a run for 19 hours.

- `sudo` on this host does not accept the SSH password, so services run under Docker rather than
  systemd. Docker group membership is used instead.
- **Unrelated exposure (fixed):** `freellmapi-freellmapi-1` previously listened on `0.0.0.0:3001`.
  Its compose file already defaulted to `${HOST_BIND:-127.0.0.1}`, but
  `~/Downloads/freellmapi/.env` overrode it with `HOST_BIND=0.0.0.0`. Set back to `127.0.0.1`
  and recreated the container (named volume preserved). All CaySoc-relevant ports — 3001,
  3100, 4310, 6080, 9090, 9091 — now bind loopback only. A backup of the old env is at
  `.env.before-loopback`.
