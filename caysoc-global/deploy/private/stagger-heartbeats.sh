#!/usr/bin/env bash
# Stagger the four always-on agents' heartbeat timers so they do not all fire
# at once. The Paperclip scheduler computes the next run as
#   lastHeartbeatAt + intervalSec
# and exposes no phase/offset setting, so we set lastHeartbeatAt directly.
#
# Run on the host (after caysoc-import.mjs, or any time timers need re-phasing):
#   bash ~/caysoc/paperclip/stagger-heartbeats.sh
set -eu
export DOCKER_HOST="${CAYSOC_DOCKER_HOST:-unix:///run/docker.sock}"
VOLUME="${CAYSOC_PAPERCLIP_VOLUME:-caysoc_paperclip_data}"
CONTAINER="${CAYSOC_STAGGER_CONTAINER:-caysoc-hb-stagger}"
IMAGE="${CAYSOC_PAPERCLIP_IMAGE:-caysoc/paperclip:2026-11}"
INTERVAL_SEC="${CAYSOC_HEARTBEAT_INTERVAL_SEC:-1800}"
# Minutes after "now" each agent should next wake. Keep >= typical run length.
PAPERCLIP_BASE_URL="${CAYSOC_PAPERCLIP_URL:-http://127.0.0.1:3100}"

# Stop Paperclip first: its embedded Postgres owns this data directory. Two
# postgres processes on the same data dir would corrupt state.
docker stop paperclip >/dev/null 2>&1 || true
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
node - <<'JS' > /tmp/caysoc-hb-plan.json
const base = process.env.CAYSOC_PAPERCLIP_URL || 'http://127.0.0.1:3100';
const offsets = { 'Sipho Nkosi': 0, 'Thandi Mahlangu': 8, 'Naledi Molefe': 16, 'Nomsa Ndlovu': 24 };
(async () => {
  const companies = await (await fetch(base + '/api/companies')).json();
  const list = Array.isArray(companies) ? companies : companies.companies || [];
  const c = list.find(x => /caysoc/i.test(x.name));
  if (!c) throw new Error('CaySoc company not found');
  const agents = await (await fetch(base + '/api/companies/' + c.id + '/agents')).json();
  const al = Array.isArray(agents) ? agents : agents.agents || [];
  const plan = al.filter(a => offsets[a.name] !== undefined)
    .map(a => ({ id: a.id, name: a.name, delay: offsets[a.name] }));
  if (plan.length !== 4) throw new Error('expected 4 core agents, found ' + plan.length);
  console.log(JSON.stringify(plan));
})().catch(e => { console.error(e); process.exit(1); });
JS

docker run -d --name "$CONTAINER" -v "$VOLUME":/paperclip --entrypoint sleep "$IMAGE" infinity >/dev/null
sleep 2
PGDATA=/paperclip/instances/default/db
BIN=/app/node_modules/.pnpm/@embedded-postgres+linux-x64@18.1.0-beta.16/node_modules/@embedded-postgres/linux-x64/native/bin
docker exec -u node "$CONTAINER" sh -c "pkill -9 postgres 2>/dev/null || true; sleep 1; rm -f $PGDATA/postmaster.pid; $BIN/pg_ctl -D $PGDATA -o '-p 54329 -h 127.0.0.1' -l /tmp/pg.log start >/dev/null; sleep 4"

cat > /tmp/caysoc-hb-stagger.js <<'JS'
const fs = require('fs');
const postgres = require('/app/node_modules/.pnpm/postgres@3.4.9/node_modules/postgres');
(async () => {
  const plan = JSON.parse(fs.readFileSync('/tmp/caysoc-hb-plan.json', 'utf8'));
  const sql = postgres('postgres://paperclip:paperclip@127.0.0.1:54329/paperclip', { max: 1 });
  const now = Date.now();
  const intervalSec = Number(process.env.CAYSOC_HEARTBEAT_INTERVAL_SEC || 1800) * 1000;
  for (const a of plan) {
    const baseline = new Date(now + a.delay * 60000 - intervalSec).toISOString();
    await sql.unsafe(`update agents set last_heartbeat_at='${baseline}'::timestamptz where id='${a.id}'`);
    console.log(a.name, 'next due', new Date(Date.parse(baseline) + intervalSec).toISOString());
  }
  await sql.end();
})().catch(e => { console.error(e); process.exit(1); });
JS
docker cp /tmp/caysoc-hb-plan.json "$CONTAINER":/tmp/caysoc-hb-plan.json
docker cp /tmp/caysoc-hb-stagger.js "$CONTAINER":/tmp/caysoc-hb-stagger.js
docker exec -u node -e CAYSOC_HEARTBEAT_INTERVAL_SEC="$INTERVAL_SEC" "$CONTAINER" node /tmp/caysoc-hb-stagger.js
docker exec -u node "$CONTAINER" sh -c "$BIN/pg_ctl -D $PGDATA stop -m fast >/dev/null"
docker rm -f "$CONTAINER" >/dev/null
rm -f /tmp/caysoc-hb-plan.json /tmp/caysoc-hb-stagger.js
# Bring Paperclip back via compose (recreates cleanly with the current image/limits).
docker compose -f docker-compose.paperclip.private.yml up -d >/dev/null
for i in $(seq 1 60); do
  if curl -fsS -m 5 http://127.0.0.1:3100/api/health >/dev/null 2>&1; then echo "Paperclip healthy after $i checks"; break; fi
  sleep 5
done
echo "heartbeats staggered"
