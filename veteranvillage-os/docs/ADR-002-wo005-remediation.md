# Work order 005 — security remediation decisions (before implementation)

Audit input: complete user-supplied CLAUDE_SECURITY_AUDIT_004 text, preserved verbatim under remediation/wo005/. The audit's separate probe attachments were not supplied. Reconstruct probes from the published descriptions and record both baseline failures and fixed results. Baseline commit 31464de, migrations 001–003, original evidence/, original manifest/hash sidecars, and authoritative JSON remain unchanged. New evidence and manifests go under remediation/wo005/. No deployment, push, merge, spending or real resident data.

## C-1: owner and RLS

Accept audit PATCH-1's NO FORCE exception for the two identity lookup tables (staff_users, veterans); retain ENABLE RLS and client policies. The application never connects as their owner. Test with an explicit NOLOGIN NOSUPERUSER NOBYPASSRLS owner. Provision test roles/extensions separately, then create application schemas and functions as that owner. Add explicit maintenance-owner policies on the other forced-RLS tables so security-definer operations work without implicit superuser bypass. Owner-only maintenance access is intentional, named, and unavailable to runtime logins. Owners can alter policies/triggers; this administrative trust boundary cannot be solved by RLS alone.

## C-2: human SOS acknowledgment

Guard INSERT and UPDATE transitions. Any non-ACTIVE state requires an immutable acknowledgment by active MFA staff; acknowledgments serialize against the alert row. Resolution/false alarm additionally requires authenticated resolver identity, nonblank notes and a database-stamped resolution time. Prevent reopening a terminal alert or clearing acknowledgment/closure metadata. Provider delivery cannot change acknowledgment state. Keep physical SOS and dispatch integration out of this phase.

## C-3: stale clocks and overnight coverage

Every accounted shift must have a stable ID, scheduled start/end and explicit facility-configured grace minutes. Missing schedule/configuration fails closed. Cap an open clock at scheduled_end + grace. Stale clock intervals never count as actual staffing; affected uncovered intervals are UNKNOWN and separately visible for escalation, including a stale prior-night clock intersecting the query window. A real valid replacement can establish coverage. Do not silently infer a default grace or roster attendance.

## H-1: immutable time events

Add a facility-scoped staff_clock_events table with database record order, recorded_by, effective_at, type and correction reference/reason. Regular events belong to the authenticated employee and a scheduled shift. Corrections require a distinct SUPER_ADMIN supervisor and append a reference to the original event. Freeze legacy shift clock columns and legacy break rows; revoke client mutation grants and forbid initial insert of prepopulated clock values. Keep existing data untouched. New coverage projections consume ordered immutable events and apply corrections without editing originals. Staff schedule fields remain separately editable under existing roles; correcting actual time never rewrites the schedule or an original event.

## H-2: human housing decisions

Revoke broad veteran UPDATE, allow profile fields only. Guard direct insert/update of tier, extension status and active housing status. Add approved_stay_tier to housing_decisions, validate approved extensions, and apply named human decisions through a SECURITY DEFINER trigger. Extension denial leaves the tier unchanged. EXIT/REINSTATE decisions change active status; no direct profile UPDATE may do so. Preserve existing decision rows and hashes.

## H-3: statement-level immutability

Add BEFORE TRUNCATE guards to every append-only domain table, including the new clock events. Test the table owner as well as runtime roles. These guards cannot constrain an administrator who intentionally disables/drops them; externally anchored checkpoints remain required.

## H-4: ledger privacy

New appends use closed event-category payload schemas: record UUID, enumerated field identifiers and fixed-length keyed HMAC digests only. No free text, personal values, arbitrary categories, arbitrary keys or unbounded lists. Validate independently in the signing service and SQL append entry point. Policy never retroactively rewrites existing immutable bytes; historical verification remains possible through explicit legacy mode. HMAC key custody and authorized source-record lookup remain backend responsibilities. Free-text amendment reasons are also rejected for new appends; use a fixed correction reason code.

## H-5: column/envelope verification

New export format carries every baseline ledger column, with BYTEA represented as canonical Base64 and BIGINT as decimal strings. The verifier compares all corresponding columns with the signed envelope and recomputes the chain hash. Missing columns are a hard failure. Explicit legacy verification is retained only for original baseline evidence and returns column_binding_verified=false. Do not silently downgrade. Preserve global-chain ordering pending CIC decision A4-2; add a server-only NOLOGIN custodian export role, never grant it to end users.

## Additional scope and remaining findings

Also reject new ledger timestamps outside ±120 seconds (M-1) while preserving old records. Keep M-2 replay IDs, M-3 geofence consent ingestion, M-4 backend identity trust, L-1 complaint intake/independent routing, L-2/L-3 chain-head redesign and L-4 Merkle interoperability explicitly open. Do not change the global-chain protocol or anonymous intake policy without the requested CIC decisions. Add a UNIQUE(previous_record_hash) defense only if compatible with the untouched global chain; contention/isolation tests must distinguish native sessions from embedded serialization.

Use pinned portable PostgreSQL 16 test binaries if obtainable, bound only to loopback with ephemeral synthetic clusters. Run the SQL suite with the no-bypass owner, plus native READ COMMITTED / REPEATABLE READ / SERIALIZABLE concurrency where supported. Never reuse, truncate or drop an operator database. Test bootstrap privileges must not be reported as the role running application SQL.
