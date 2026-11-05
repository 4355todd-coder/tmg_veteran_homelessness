# CIC verification — work order 007

Prepared November 5, 2026, America/New_York. Baseline `d32184867024cf2819ae545d6e8f2396fcce603f`. Todd M. Swain retains final authority; independent DICK/Claude/CIC acceptance of this remediation is pending.

Disposition: **R1–R3 are remediated and pass native PostgreSQL 16.15 regression/upgrade/concurrency tests. Full embedded database acceptance is resource-blocked. Production / real-resident-data release remains NO-GO.** No deployment, push, merge, spending, or real resident data occurred.

## Audit input and preservation

The user identified Downloads as audit 006's location. All eight supplied files were read and copied verbatim into claude-input/: the complete findings/probe JSON and source, proposed 005 SQL, patch verification source/results, populated-upgrade source/results, and Linux runner. audit-package.json records original names, lengths and SHA-256 hashes. No separate narrative audit document was present; this report does not claim to have read one.

The supplied findings enumerate R1 (three-hour self-backdating), R2 (duplicate CLOCK_IN), and R3 (rescheduling an old open clock to conceal an unattended night). Residual R4/R5 and earlier open findings are preserved separately below. Reviewer outputs are input evidence, not substituted for our own tests. The original proposal's 13 passing checks and its earlier populated-upgrade report are retained unchanged.

Our baseline probes independently reproduce all three on untouched migrations 001–004 and coverage source from d321848, in both embedded PGlite and native PostgreSQL 16.15. Baseline JSON reports show an unattended eight-hour night changing from UNKNOWN to COVERED after rescheduling. A separate disposable application of the supplied proposal also reproduces an invalid first CLOCK_OUT being accepted: SQL NULL in the proposal's condition bypassed its guard. Candidate 005 closes that edge without changing the preserved proposal.

**Preserved:** migrations 001–004 byte-for-byte; original specification (48,551 bytes; SHA-256 `a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723`); root historical manifests/evidence; every WO005 report; original 31464de Git bundle; d321848 commit; marketing assets and main. preservation-before.json / preservation-results.json verify 51 protected file hashes and all eight reviewer inputs. New outputs are confined to WO007 and new/updated development code.

## Remediation and deliberate differences from the proposal

| Defect | Implemented control | Evidence |
| --- | --- | --- |
| R1: unauthorized backdated clock-ins | Ordinary events must be within the proposed five-minute server-time window. 004's future bound remains. Older corrections require a distinct SUPER_ADMIN supervisor, matching authenticated actor and correction target. Original timestamps/entries remain immutable. | Three-hour late self-entry and late CLOCK_OUT rejected; within-window original accepted; self/unauthorized correction and forged recorded time rejected; independent supervisor correction succeeds. |
| R2: duplicate clock events | NULL-safe finite-state machine; only CLOCK_IN starts a stream; break pairs must balance; CLOCK_OUT is terminal for ordinary events. Existing/adjusted chronology is checked. Invalid legacy streams reject new ordinary events rather than being silently repaired. | Empty-stream CLOCK_OUT/BREAK_START/BREAK_END reject; duplicate CLOCK_IN/CLOCK_OUT/BREAK_START/BREAK_END and invalid transitions reject; valid break cycle succeeds; rollback preserves state. |
| R2: concurrency/order | Protected clock_event_revision row UPDATE serializes each shift and causes stale repeatable-read/serializable snapshots to abort. Reassign event_number after the lock so pre-trigger defaults cannot invert committed history. Revoke inherited table-wide shift INSERT and grant only pre-005 columns, keeping revision client-inaccessible. | Nine duplicate races / 18 attempts across READ COMMITTED, REPEATABLE READ and SERIALIZABLE produce exactly one accepted event per pair. A deliberately delayed pre-trigger identity allocation still exports CLOCK_IN before BREAK_START. Revision INSERT/UPDATE and event identity override are denied. |
| R3: staffing schedule concealment | Freeze scheduled times, employee and coverage role once any legacy clock, break or clock event exists. Serialize first clock against schedule changes. Station location remains editable. | Worked schedule/employee/role changes reject; unused scheduling and station updates work; legacy columns/breaks also freeze schedules; three isolation-level schedule/clock races hold. |
| R3: engine defense | A stale open clock predating a relabeled schedule beyond the explicit grace cannot count as attendance; affected uncovered intervals remain UNKNOWN with zero actual staff. Valid replacement attendance can establish coverage. | Relabeled old clock produces 480 UNKNOWN minutes, zero actual staff; normal overnight unpaid break remains a 30-minute gap with 450 paid minutes. |

New schema change is only migration 005_clock_integrity.sql. The original proposal is a distinct archived input. Extra NULL handling, row-versioning, post-lock ordering, chronological validation, legacy ambiguity handling, revision grants, employee/role freezing and coverage defense are documented in ADR-003. They do not modify migrations 001–004 or old canonical payloads.

Schedule changes for already worked shifts are deliberately rejected; an operational correction/reassignment workflow needs separate reviewed design. UNKNOWN coverage is an escalation signal, not proof of absence, an automated payroll deduction or a housing decision. Invalid legacy duplicate streams remain readable and unchanged for independent review; this migration does not invent a deletion/invalidation policy.

## Actual tests

Native-results.json and each native-*.tap record the exact migration 005 SHA-256. The final native execution includes **40 passed, 0 failed, 0 skipped** across eight suites:

| Native suite | Passed |
| --- | ---: |
| Existing database/RLS controls | 13 |
| Existing audit 004 security regressions | 10 |
| Checksum migration runner | 1 |
| Role matrix: 900 operation checks, 25 baseline tables, nine principals | 1 |
| Existing ledger isolation/concurrency and bounded contention | 1 |
| New clock-integrity regressions | 10 |
| New multi-session clock/schedule/order races | 3 |
| Populated 004→005 upgrade | 1 |

Native engine: PostgreSQL **16.15**, Windows x64. Application migrations and SQL run with database/table/function owner vv_owner, **NOSUPERUSER/NOBYPASSRLS**. Native session_user is vv_test_runner, also created NOSUPERUSER/NOBYPASSRLS. Administrator bootstrap provisions only the isolated test roles, Auth fixtures and extension. Raw owner attributes appear in TAP. Each native server was stopped; its newly created disposable runtime was removed only after shutdown and absolute-path/PID checks.

The ledger control still performs 96 signed appends (32 at each of three isolation levels) across up to ten independent sessions. All existing SOS human acknowledgment, housing decision, immutable record/TRUNCATE, facility isolation, MFA, payload allowlist and complete-column tamper controls pass on PostgreSQL 16. New clock tests add 18 simultaneous duplicate attempts, schedule/edit races and a pre-trigger-order regression. Role-matrix scope remains local positive/negative reads plus denied cross-facility writes; it is not every legitimate business action combination.

The populated upgrade runs the **original d321848 migration runner** extracted from Git, seeds real synthetic rows including duplicate legacy clock history, legacy clock columns and signed ledger records, then applies current 005. Every existing domain row (excluding the new revision metadata field) and all four original migration checksums remain byte-equivalent in the snapshot. The signed ledger still verifies, reapplication is a no-op, legacy bad history is retained but cannot accept a new ordinary event, and a new valid shift can clock in.

### Embedded result — explicitly not all green

The final complete embedded invocation reports **20 passed, 36 initialization failures, four native-only skips** out of 60, exit code 1. All 36 failed database cases failed in PGlite/WebAssembly initialization (`WebAssembly.Memory(): could not allocate memory`), before their database assertions or owner setup. embedded-results.json classifies those cases as **BLOCKED_RESOURCE** while retaining the raw failure counts and every per-file exit code. Raw per-file TAP is in embedded/. Do not interpret the 36 cases as passing or silently convert them to skips.

The 20 passing pure cases cover Auth adapter contracts (mock provider), canonicalization/signatures/Merkle verification, clock projection and coverage accounting. The four native-only skips correspond to tests that actually pass in the separate native run. An earlier focused sequential embedded run of clock-integrity plus prior security regressions passed 20 cases, but that earlier candidate lacked the final revision-column INSERT restriction; it is not acceptance for final 005.

The desktop exhausted disk and memory/commit capacity during initial full attempts. Only stopped disposable WO007 clusters were removed (about 260 MB reclaimed), preserving all older files and databases. Per-suite native cleanup enabled all native tests to finish. Sequential embedded attempts, reduced compilation, NodeFS disk backing, smaller shared buffers and a reduced-initial-memory experiment did not establish complete embedded acceptance. The stalled experiment was stopped and its 64 MB setting reverted. Resource failures and actions are recorded under resource-attempt/. Complete embedded parity requires a rerun when sufficient memory/commit capacity is available.

JavaScript syntax, original 001 schema regeneration, protected-file checks, full-column verification of the unchanged WO005 fixture, and explicit legacy fixture verification were run successfully. The latter still returns column_binding_verified=false by design; it is not database-column verification or external anchoring. Neither fixture uses real resident data or externally trusted checkpoints.

## Remaining blockers and residual findings

- **Embedded acceptance:** resource-blocked database cases require a complete rerun. Final native success does not erase the embedded exit code 1.
- **Hosted Supabase:** real Auth/MFA tokens, role ownership/membership, exposed schemas and backend host isolation remain untested. No approved hosted project was used.
- **Audit 006 R4 (Low):** a trusted writer can put arbitrary hex into a digest slot; schema validation cannot prove HMAC provenance. Backend key/source-record trust needs reviewed design.
- **Audit 006 R5 (Low):** explicit legacy mode does not compare SQL columns. Strict full-column mode is the default; legacy mode's false column-binding flag must not be treated as full verification.
- **Earlier M-2/M-3/M-4:** resident-service idempotency, database geofence consent enforcement and backend-asserted identity remain open. Geofence must remain disabled until consent controls exist.
- **Earlier L-1/L-3/L-4:** resident/anonymous complaint intake and independent routing, public advisory-lock DoS despite bounded waits, and Merkle interoperability remain open. L-2 predecessor uniqueness and M-1 timestamp freshness remain implemented and tested where applicable.
- **Operational/approval gates:** independent CIC review; approved retention/HMAC/KMS/TSA/storage/checkpoint infrastructure; V1.1 migration/restore; scheduled coverage/UNKNOWN escalation; physical SOS/UPS/WAN/dispatch and field acceptance remain outstanding. No legal admissibility or life-safety deployment certification is claimed.

## Delivery

The new commit is a descendant of d321848 on feature/veteranvillage-phase1. FILES-CHANGED.json lists all changed paths; FILE-MANIFEST.json and SHA256SUMS.txt under WO007 cover current artifacts without overwriting historical inventories. Dependency/cache and disposable runtime directories are excluded. Hash checks and Git preservation checks are recorded before commit and rechecked after it. No push, merge, deployment or real resident data.
