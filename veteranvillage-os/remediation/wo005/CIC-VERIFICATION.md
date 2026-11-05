# CIC verification — work order 005

Prepared November 4, 2026, America/New_York. Baseline: `31464dec7c8e50e32c145f0a86d2df818932828f`. Codex engineering self-verification; independent acceptance by DICK/CIC is pending. Todd M. Swain retains final approval.

Disposition: the three Critical and five High audit defects are locally remediated and regression-tested. **Production / real-resident-data release remains NO-GO** pending the outstanding infrastructure, privacy, operational and CIC decisions below. This report does not certify a deployed system.

## Audit and preservation

The complete pasted audit text is preserved verbatim as `CLAUDE_SECURITY_AUDIT_004.txt`; its SHA-256 appears in preservation results. The separate reviewer probe scripts, raw attachments, and referenced V1.2.0 review were not provided. This work reconstructs the eight defect probes from the supplied audit descriptions; it does not claim to have read those missing attachments.

`baseline-probes.json` and `native-wo005-baseline-probes.mjs.tap` record all eight defects reproduced on original commit 31464de against native PostgreSQL 16.15. C-1 produced SQLSTATE 54001, stack depth limit exceeded. Other probes reproduced unacknowledged SOS closure, time overwrite, housing approval bypass, owner TRUNCATE, raw personal payload insertion, unchecked column tampering, and false overnight coverage. Data was explicitly synthetic; baseline mutation probes used disposable copies and rolled back.

Migrations 001–003, original evidence/, baseline JSON, original root manifest/hash list, original Git bundle, original commit and marketing assets remain unchanged. `preservation-before.json` and `preservation-results.json` provide byte hashes. No original ledger/evidence bytes are rewritten by migration 004. New schema columns do not alter original canonical payloads. The authoritative JSON remains 48,551 bytes, SHA-256 `a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723`.

## Defects closed

| Finding | Remediation | Regression evidence |
| --- | --- | --- |
| C-1 / P14 | NO FORCE only on staff_users/veterans; RLS retained. Explicit, named maintenance-owner policies for forced tables support definer functions without hidden superuser bypass. Application never connects as owner. | Non-superuser database/table/function ownership; staff and resident reads, MFA rejection and facility isolation. Full SQL suites also run with native non-superuser login. |
| C-2 / P3 | Alert transitions require immutable human acknowledgment; terminal states require authenticated named resolver, notes and DB-stamped time. Acknowledgments serialize against alert; delivery never supplies acknowledgment; terminal metadata cannot be cleared/reopened. | Delivered provider message fails to authorize ACKNOWLEDGED/DISPATCHED/RESOLVED/FALSE_ALARM; wrong staff and empty notes rejected; genuine acknowledgment → resolution succeeds. |
| C-3 / P12 | Scheduled shift identity and explicit facility grace required; open clock capped at scheduled end + grace, stale intervals become UNKNOWN with zero actual staffing rather than COVERED. | Three-day stale clock yields 480 UNKNOWN minutes, zero actual staff; missing schedules/config fail closed; grace boundary, replacement and overnight break tests. |
| H-1 / P2 | Legacy clocks/breaks frozen. Immutable staff_clock_events plus distinct-supervisor correction references; effective projection preserves originals. Clients cannot insert DB event-order or recorded-time fields. | Original overwrite denied, own correction denied, independent supervisor correction retained alongside original; event-order override denied; complete overnight clock/break event projection. |
| H-2 / P1 | Profile-only UPDATE grants; protected initial state and changes guarded. Named housing decisions apply approved tier/extension or EXIT/REINSTATE through a definer trigger. | CASE_MANAGER and owner direct tier/status changes denied; initial approved-profile bypass denied; approved named decision applies 90-day tier and retains the immutable decision. |
| H-3 / P10 | BEFORE TRUNCATE guards on ledger, receipts, consents, acknowledgments, decisions, clock events and frozen breaks. | Non-superuser table-owner TRUNCATE rejected for all seven, counts unchanged. Administrative disabling/dropping of guards remains outside this control. |
| H-4 / P6 | Closed per-category payload schemas in signing service and SQL. UUIDs, enumerated field names and fixed-size keyed digests only; correction reasons use codes. | Synthetic name/phone/case note, extra keys, personal field names, arbitrary categories and free-text correction reasons rejected in both paths; allowed reference/digest event succeeds. |
| H-5 / P9 | Full-column export, server-only NOLOGIN custodian role, strict column-to-envelope comparison and recomputed hash. Missing columns fail. | Every exported baseline metadata column tampered independently fails; real SQL actor/category edits fail verification; incomplete export fails. Original compatibility mode is explicit and returns column_binding_verified=false. |

Additional closures: **M-1/P7**, reject new timestamps more than 120 seconds from database time; **L-2**, UNIQUE(previous_record_hash) prevents a second global-chain successor as a database constraint. Existing historical records remain intact. Backdated raw SQL insert regression passes. New service HMAC helper binds digest to facility, record, field and value; keys must remain server-held and approved.

## Actual validation and limits

Final raw logs are authoritative; JSON summaries include migration 004 SHA-256 so results can be matched to the exact artifact.

- Full Node 24.15.0 suite: **45 passed, 0 failed, 1 skipped** out of 46. PGlite reports PostgreSQL 18.6. The skipped case is native-only multi-session concurrency and is run separately below.
- Native PostgreSQL **16.15**: **26 passed, 0 failed, 0 skipped** across database (13), security regressions (10), migration (1), role matrix (1), and native isolation/concurrency (1). Each suite uses its own new loopback test cluster and the final report records server shutdown.
- Application migrations and SQL run as database/table/function owner `vv_owner`, **NOSUPERUSER, NOBYPASSRLS**. Native `session_user` is restricted `vv_test_runner`, not postgres. Superuser bootstrap provisions only roles, auth fixtures and the extension. Embedded `session_user=postgres` is explicitly not claimed as independent login verification; native login tests supply that evidence.
- The role matrix executes **900 operation checks across all 25 baseline tables and nine principals**. It seeds valid rows in two facilities, checks expected local positive/negative reads, and exercises denied cross-facility INSERT/UPDATE/DELETE. It does not enumerate every legitimate business write/state combination. Targeted positive service paths are covered separately. The 26th domain table (clock history) has targeted ownership/correction tests.
- Native concurrency: **32 appends at each of READ COMMITTED, REPEATABLE READ and SERIALIZABLE**, up to ten independent sessions; 96 complete exported signed rows verify as one chain. Whole-transaction retries include chain-specific uniqueness collisions from stale repeatable-read snapshots. A hostile advisory-lock holder causes bounded lock timeout, no partial append and a still-valid chain. This mitigates waiting; it does not remove L-3's public-lock DoS mechanism.
- Original 31 test cases were rerun with expectations updated for intended security changes: the two FORCE exceptions, the added clock table, explicit schedule/grace, constrained payloads, approved stay tier, complete-column verification, fourth migration and non-superuser setup. Three event-projection tests, ten security regression cases and the matrix were added. No old failure was hidden as a pass.
- First native attempt failed because the test login lacked PostgreSQL 16's explicit SET ROLE permission for newly created roles. Corrected fixture grants preserve no-superuser/no-bypass attributes. `native-attempt1/` retains that failed attempt. A Windows pipe-handling startup issue was also corrected; final runners stop all successfully started clusters.
- JavaScript syntax, byte-identical original schema regeneration, standalone complete-column verifier, explicit historical compatibility verifier and preservation hashes pass. Demo records are synthetic; no private key is saved; neither demo is externally anchored.

## Remaining Medium / Low findings

| ID | Status | Remaining work |
| --- | --- | --- |
| M-1 | CLOSED locally | New-append database freshness guard and P7 regression. External timestamp authenticity remains separate. |
| M-2 / P4 | OPEN | Client event IDs and idempotent replay for meals/presence/nightly checks. No claim of duplicate-free resident-service replay. |
| M-3 / P5 | OPEN | Database consent-gated geofence ingestion, consent total order/withdrawal handling. Geofence must stay disabled pending this work. |
| M-4 / P8 | OPEN trust boundary | Backend still asserts DB request claims after Auth validation. Host/network-restricted writer login, claim-setting audit and possible in-DB JWT verification need approved hosted infrastructure/CIC decision. |
| L-1 / P11 | OPEN | Resident and anonymous complaint intake and independent routing need CIC A4-5/F-13 policy. Existing read confidentiality retained. |
| L-2 | CLOSED locally | Unique predecessor constraint; global chain retained pending A4-2. |
| L-3 | PARTIALLY MITIGATED / OPEN | Two-second lock timeout bounds waits and fails closed. An actor able to hold the public advisory key can still deny appends. Restricted locked chain-head row / protocol review remains needed. |
| L-4 | OPEN | Merkle index/tree-size binding and RFC6962 interoperability remain unchanged. |

These open items are not silently marked outside scope or passed. In particular P4/P5/P8/P11 were not converted to passing remediation regressions. The work order mandated Critical/High closure; the audit's broader all-probe gate remains incomplete until those open findings are addressed.

## Remaining blockers and CIC decisions

1. Approved hosted Supabase project: real Auth/MFA/JWT, owner attributes, PostgREST exposed schemas, role membership and secret/network boundaries. None was exercised against the hosted provider.
2. Independent DICK/Claude/CIC review of migration 004, payload categories, no-login maintenance/custodian roles, and new clock/housing workflows. A4-1 uses the reviewer's local recommendation; A4-2 global-vs-facility chain and A4-4 identity trust remain undecided.
3. External immutable anchor, RFC3161 trust-chain validation, KMS/HSM signing and HMAC key management, retention classes and trusted checkpoint distribution. Custodian export exists locally but no live custodian authorization/deployment is configured. Storage/TSA receipts are not externally verified.
4. M-2, M-3, M-4, L-1, L-3 and L-4 above; exhaustive positive business-operation matrix and integration of automatic audit events for all business mutations remain incomplete.
5. V1.1 source/data upgrade, forward-fix/restore rehearsal, scheduled coverage worker/UNKNOWN escalation, physical SOS gateway, UPS/WAN loss tests, dispatch and field acceptance are not established by these software-only tests.
6. Native portability: local binaries target Windows x64. CI on another platform needs its own approved pinned PostgreSQL 16 runtime. Node 24 and current Windows native acceptance were run here; the initial audit's Node 22 run is not used as runtime acceptance.

No push, merge, production deployment, destructive operator-database operation, spending or real resident data occurred. Negative mutation probes touched only fresh synthetic clusters. Existing immutable evidence was preserved, not corrected in place. New file inventory/hashes are separate under this work-order directory. The remediation commit is a descendant of 31464de; the baseline commit and main remain unchanged.

## References

- User-supplied Claude audit 004 (preserved text).
- [PostgreSQL 16 row-security owner behavior](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)
- [Portable PostgreSQL package source](https://github.com/leinelissen/embedded-postgres)

The supplied README reproduces each evidence command and distinguishes bootstrap, application ownership, native sessions, historical verification and external trust.
