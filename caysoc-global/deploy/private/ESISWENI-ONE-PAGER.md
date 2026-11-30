# ESISWENI — Governed SA Signal Intake

**One-pager for the South African state security services and subsidiary agencies**
Prepared 2026-11-30 · Internal / role-gated · SAST (UTC+2)

---

## The ask

Fund and stand up a **passive, governed signal-intake and evidence cell** for SA public-safety and intelligence work. Esisweni is not an offensive tooling programme. It is the layer that turns public current-affairs signals into hash-linked, human-approved, ZAR-valued evidence that survives audit and POPIA scrutiny.

**Delivered on infrastructure that already runs.** The CaySoc Global Paperclip deployment is live on a private host: 11 South African agents, 7 FreeLLMAPI model routes, Paperclip `127.0.0.1:3100`, aggregator `127.0.0.1:4310`, swarm JSON-RPC `127.0.0.1:9090` / telemetry `:9091`, TorBot, Ollama. Nothing public-facing. No Tailscale Funnel. UI via SSH tunnel.

---

## Real Paperclip anchor (verified IDs, 2026-11-30)

**Company** `7538e115-2137-4b09-84ac-c98c950c679f` — CaySoc Global (single company, 11 uniquely named SA agents, legacy aliases preserved).

**Goals**

| ID | Goal | Status |
|---|---|---|
| `1d280a1a-4efe-4056-b5e0-7f11245270d7` | Unify CaySoc Global operations | active |
| `24663b2b-5399-4d21-aee1-9a83903c391c` | Governed security & evidence pipeline | active |
| `e2fe0b76-54b2-48dc-bd01-39aae7d31713` | Unified dashboard and 0-Day/ZAR telemetry | active |
| `4bdd6d01-0a84-43a5-9e21-2f4212710f2e` | Protect South Africans from impersonation fraud | planned |
| `94b7362c-41d0-4575-bb33-014175936b49` | POPIA-ready evidence discipline | planned |

**Projects**

| ID | Project | Status |
|---|---|---|
| `d7ade369-f868-44f2-bb6e-316b8b9b95ea` | Unified Operations Command | in_progress |
| `ca64dfda-5f52-4942-911c-2b0ad3541fcd` | Governed Evidence & Approval Pipeline | in_progress |
| `819b61fa-125f-437d-be79-831ff4f9d1f9` | 0-Day Telemetry & ZAR Valuation | in_progress |
| `a621139d-90ce-4a33-af11-7e6263be1aa5` | SA SME Risk & Community Signals | planned |
| `98c30efa-2329-403f-8951-f5187308056c` | SA Impersonation & Scam Watch | planned |

**Routines**

| ID | Routine | Status | Posture |
|---|---|---|---|
| `0d73542f-6408-4273-9564-bc2eb841014c` | CSG Ops Heartbeat | active | always-on |
| `7f8d9211-4188-44ff-b516-26d1032cff07` | CSG Daily Status Digest | active | always-on |
| `9f1280f4-a77a-4067-9a1e-53cb6c1f5778` | CSG Weekly Portfolio Review | active | always-on |
| `0e24cc4d-7a36-4459-89c8-c262e135bf5b` | SA Scam Pattern Watch | active | wired to Esisweni CLI intake, rev 7, trigger ON (`0 6,12,18 * * *` SAST) |
| `84b0e97a-2509-44c9-b0d0-9f9c7b5cebe4` | Evidence Freshness Gate | paused | wired to `compliance-gap-check` CLI, rev 5, trigger OFF |
| `963d0a0c-2515-4cbb-9b0c-5aec5d553f08` | SA Current-Affairs Intake | paused | trigger OFF |
| `73047c76-ef04-4c7f-9686-d94599718f3f` | Infrastructure & Utility Risk Watch | paused | trigger OFF |

**Outcome tasks** — CAY-347 (weekly SA scam pulse), CAY-348 (0-day/ZAR reconciliation), CAY-349 (stale evidence gaps), CAY-350 (duplicate/alias verification) — all **done**, picked up by the normal heartbeat flow.

---

## Capability stack

1. **Passive intake** — `esisweni` MCP server, authored at `D:\Trixt001z\MCP\esisweni-mcp\esisweni_mcp.py` and deployed on the private host at `/home/cx/caysoc/esisweni-mcp/esisweni_mcp.py` (launch via `run.sh`). Same FastMCP surface as the existing `nmap-mcp`, `nuclei-mcp`, `burp-mcp`, `wireshark-mcp`. Reads allowlisted public HTTPS RSS/Atom feeds only. HTTPS, exact host allowlist, default port 443, no embedded credentials, DNS checked for non-public addresses, redirects re-validated. **No active probing, no writes to any target.**
2. **Redaction at intake** — emails, SA phone numbers, 13-digit SA IDs, account numbers and secrets are replaced before storage. Raw victim detail never enters an issue, comment or pulse.
3. **Evidence chain** — SHA-256 over canonical record JSON, SAST timestamp, append-only per-signal records, hash-based dedupe. `evidence_export()` produces JSONL for the Thursday handoff.
4. **Pivot methodology** — `pivot_tree()` yields six numbered pivots: tool, exact query syntax, expected output, next pivot, free/paid flagged. Corroborates a public signal; never produces a person dossier.
5. **Human gate** — `request_approval()` and `publish_pulse()` require a named approver token from `ESISWENI_APPROVERS`, compared with `hmac.compare_digest`; only a token fingerprint is stored. Publication is local Markdown only, classified INTERNAL. No external publish.
6. **ZAR-first valuation** — `classify_signal()` stores ZAR impact; USD is derived at display time by the aggregator. Aligns with the `0-Day Telemetry & ZAR Valuation` project.
7. **Freshness gate** — `compliance_gap_check()` reports `MISSING_APPROVAL`, `MISSING_EVIDENCE_HASH`, `STALE_EVIDENCE`, `UNCLASSIFIED_CATEGORY`, `INVALID_TIMESTAMP`; fed by the Evidence Freshness Gate routine's JSONL export.

---

## Delivery phases

| Phase | Scope | Gate |
|---|---|---|
| 1 — Prove (done) | Single active routine (Scam Watch), 4 outcome tasks closed, intake server verified | operator reviews |
| 2 — Widen (pending) | Enable SA Current-Affairs Intake (07:00 SAST) | after one clean Scam Watch pulse |
| 3 — Harden (pending) | Enable Evidence Freshness Gate + `compliance_gap_check` | after POPIA control-owner sign-off |
| 4 — Extend (pending) | Enable Infrastructure & Utility Risk Watch (Tue 09:00 SAST), read-only | after scope approval |
| 5 — Handoff | JSONL evidence export, ZAR-first dashboard, named-approver workflow | Thursday handoff format |

Only **one** new routine is live today. The other three stay paused with disabled triggers — sustainable on the 5.7 GB host.

---

## What this programme does not include

No RATs, C2, loaders, stealers, keyloggers, rootkits, ransomware, persistence, anti-cheat evasion, target dossiers or jailbreak harnesses are part of Esisweni. Offensive paths (Ibhubesi / CayScaN / Cameradar) remain authorised-lab only, with written scope, named human approval and evidence. This is the defensive version of the architecture: same discipline, different purpose.

---

## Commercial frame (independent contractor cover)

12 years in offensive security and authorised assessment operations; current engagement is infrastructure hardening under a 90-day SentinelCore audit contract with MIT Lincoln Laboratory technical oversight. Deliverables are read line by line by the oversight lead; passive-only posture is a contract requirement. Thursday handoff goes to the programme manager and the client CISO simultaneously. SOC 2 Type II evidence trail; NIST SP 800-53 AU-2 logging. All work is scoped, timestamped and hash-linked.
