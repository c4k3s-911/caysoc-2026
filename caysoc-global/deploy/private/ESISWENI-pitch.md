# ESISWENI — Passive Threat Intelligence & Governed Evidence Platform

**A capability proposal for South African state entities and subsidiaries**
Anchored to the deployed CaySoc Global Paperclip platform. Prepared 2026-11-30.

---

## 1. The offer

Esisweni ("the place of witnesses") turns public, passive signals into court-ready,
POPIA-compliant evidence — with an auditable chain of custody from first observation
to authorised publication.

This is a **protective** capability. It does not attack, persist, inject, or write to
third-party systems. It is built for entities that must answer to oversight: national
and provincial departments, state-owned companies, regulators, and their security
subsidiaries.

## 2. Why this is credible — the real system behind it

The proposal is not a slide. It is derived from a running deployment:

- **One company, eleven named agents** — CaySoc Global, South African agent identities,
  seven distinct model routes with measured failover.
- **Private by design** — Paperclip bound to `127.0.0.1:3100`, aggregator to
  `127.0.0.1:4310`, swarm JSON-RPC `127.0.0.1:9090` and telemetry `:9091`.
  No public exposure; UI reached only over SSH tunnel.
- **Governed Evidence & Approval Pipeline** — hash-linked, SAST-timestamped,
  owner-assigned findings; nothing sensitive publishes without named human approval.
- **0-Day Telemetry & ZAR Valuation** — reconciled stream counts, ZAR primary /
  USD secondary, governed detail role-gated and never published raw.
- **Operational rhythm** — heartbeat routines already live; SA Scam Pattern Watch
  active on `0 6,12,18 * * *` SAST; three further SA routines staged and paused.
- **Tested scale** — five goals, five projects, seven routines, 11 agents on a
  5.7 GB host with sustainable concurrency.

## 3. Capability layers

### Layer A — Passive intake
SA-relevant public sources: news/RSS on electricity, municipalities, banking, tax and
courier services; opt-in scam and brand-impersonation indicators; public-facing service
posture. Read-only. No active scanning, no writes, no persistence.

### Layer B — Pivot graph, not target dossiers
Each signal produces a numbered OSINT pivot tree: tool name, exact query syntax,
expected output, next pivot, free vs paid source flagged. The output is a **relationship
graph**, never a person dossier. Every pivot is evidence-linked and reproducible.

### Layer C — Evidence discipline
Every artefact: content hash, SAST timestamp, owning agent, approval state, POPIA and
ISO 27001 control mapping. Stale evidence is flagged, not silently reused. ZAR-first
impact valuation with USD secondary.

### Layer D — Approval gates
Offensive or disruptive action is excluded by design. Anything sensitive requires
scope, named human approval and an evidence hash — the same rule already enforced in
the deployment.

### Layer E — Handoff
Outputs match the formats oversight bodies accept: SOC 2 Type II evidence trail,
NIST SP 800-53 AU-2 logging, Splunk/CrowdStrike REST shapes, Thursday-style
simultaneous handoff to technical and security leadership.

## 4. Phased delivery

| Phase | Outcome | Exit gate |
|---|---|---|
| 1 — Foundation | Private platform, governed pipeline, one live SA watch routine | Host health 200; zero public binds |
| 2 — Intake | Passive SA feeds and pivot-tree templates operational | Reproducible graph, no raw victim data |
| 3 — Evidence | Hash-linked register, freshness gate, ZAR valuation | Reconciled totals; role-gating verified |
| 4 — Assurance | Approval gates, audit export, oversight handoff | Clean evidence trail; signed off |
| 5 — Subsidiary rollout | Repeat the pattern per entity under its own scope | Per-entity scope and approval recorded |

## 5. Governance and exclusions

**In scope:** passive collection, public-source correlation, redacted aggregates,
evidence handling, audit export, ZAR-first reporting.

**Explicitly out of scope:** malware, RATs, loaders, stealers, keyloggers, rootkits,
ransomware, file lockers, anti-cheat evasion, targeting of named individuals, and any
active or destructive operation. The tooling collection in `D:\Trixt001z` is not part
of this proposal and is not used in its delivery.

## 6. Commercial shape

Priced in ZAR, USD as secondary reference. Phase-gated milestones, each with a named
deliverable and acceptance gate. Per-entity scoping keeps each subsidiary engagement
inside its own mandate. Exact figures are set with the procuring entity.

---

*Status: ready to brief. Built from the deployed CaySoc Global platform, not from a
toolkit.*
