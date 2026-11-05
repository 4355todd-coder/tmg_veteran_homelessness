# CIC verification report — Phase 1 engineering artifacts

Prepared November 4, 2026 (America/New_York). Engineering self-verification by Codex; independent DICK/CIC acceptance has **not** occurred. Todd M. Swain retains final approval authority.

Disposition: **development artifacts ready for review; target-infrastructure acceptance blocked; no production approval claimed.**

## Preservation and scope

Branch: `feature/veteranvillage-phase1`. All new deliverables are confined to `veteranvillage-os/`. Existing tracked marketing files have no Git diff against `main` at `cb4a592a66ea8e6512eba989252643bcc6845049`. Working-tree SHA-256 values and Git-normalized blob IDs are recorded in `evidence/integrity.json`; Windows line endings explain raw working-tree/blob differences. No existing source files were edited or deleted.

The original baseline outside the repository remains read-only. Its development copy is exactly 48,551 bytes, with SHA-256:

`a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723`

Both copies were compared byte-for-byte. Git attributes disable text conversion for the baseline. The engineering JSON was not reformatted, amended, or regenerated.

## Delivered implementation

| Area | Executable artifacts and boundary |
| --- | --- |
| Decisions | ADR-001 records facility, authentication, ledger, signature, exclusion, and archive additions before their implementation. |
| Database | 25 baseline domain tables in `vv`; 2 private facility/membership infrastructure tables; migration checksum history. All baseline column names retained. `facility_id` on every domain table; composite domain foreign keys; facility-code consistency; interval constraints. |
| Access | Forced RLS on all 25 tables, explicit staff role policies, own-resident reads, anonymous denial, staff MFA, active identity/membership checks, private provisioning, complaint-subject exclusion, no application DELETE/TRUNCATE. |
| Authentication | Supabase Auth bearer validation adapter and backend writer entry point. No substitute identity provider or invented MFA verification. Local tests use mock Auth responses and synthetic database claims. |
| Ledger | Restricted NOLOGIN writer role; authenticated staff binding; global transaction lock; contiguous BIGINT sequence allocation; RFC 8785 library; full-envelope SHA-256; detached Ed25519 service attestation; immutable originals and amendment references. |
| Independent verification | Standalone CLI rejects noncanonical bytes, untrusted keys, invalid signatures, altered payloads, order/gaps, cross-facility amendments and terminal truncation against a separately trusted checkpoint. |
| Archives | Separate immutable receipt table, deterministic Merkle roots/proofs and fail-closed external evidence adapter contract. No real external retention or timestamp proof is claimed. |
| Coverage | Actual clocked intervals, paid/unpaid break accounting, overlapping-break union, deduplication per employee, replacement availability, UTC overnight/DST behavior, UNKNOWN coverage and explicit requirements. No operational worker/dispatch. |
| Reproducibility | Pinned npm lockfile with registry integrity hashes, Python schema generator with baseline check, checksum migration runner, raw TAP results, native PostgreSQL test runner, signed synthetic sample, verifier CLI, file manifest and SHA-256 list. |

Baseline global Auth/email uniqueness is retained: staff/resident identity rows are scoped to one facility. Multi-facility identity sharing would need a separately reviewed change. Facility-specific room uniqueness is an explicit ADR addition. No shared-kiosk resident secrets or raw location data are introduced.

## Actual test results

`evidence/test-results.json` and `evidence/tests.tap` contain the recorded results:

**31 tests passed; 0 failed; 0 skipped; 0 cancelled.** Node v24.15.0. Embedded SQL executed against **PostgreSQL 18.6, PGlite 0.5.15**, with `btree_gist` loaded. This is actual SQL execution, but not acceptance on the specified PostgreSQL 16 server.

| Executed checks | Result and limit |
| --- | --- |
| All 25 tables, baseline columns and forced-RLS flags | PASS; structural coverage for all tables. Role/row behavior exercised on representative service, identity, complaint and ledger tables; not an exhaustive role × table × operation matrix. |
| Cross-facility/resident reads, cross-facility inserts/FKs, facility movement | PASS in embedded PostgreSQL. |
| Anonymous access, client role escalation, direct ledger writes/RPCs, missing MFA, inactive staff/membership | PASS in embedded PostgreSQL. |
| Housing approver/appeal, consent immutability and recorder binding, complaint confidentiality | PASS in embedded PostgreSQL. |
| Bed/shift exclusion and ledger/receipt immutability | PASS in embedded PostgreSQL. |
| 20 queued callers, SQL-vs-Node hashes/bytes, stale head rejection, rollback without sequence gap | PASS in embedded single-session engine. **Does not establish simultaneous PostgreSQL-session race behavior.** |
| RFC number/string/UTF-16 ordering vectors, malformed values/Unicode, duplicate keys | PASS. Vetted upstream canonicalization package pinned to `canonicalize` 5.1.0 with application input validation; this is not independent certification of the package. |
| Ed25519 tamper/wrong-key/order/facility/amendment/truncation tests | PASS. |
| Merkle odd/even proofs and missing/unverified external receipts | PASS; positive external-adapter response is explicitly simulated. |
| Coverage: paid/unpaid/open/overlapping breaks, overnight, DST, replacement, duplicate employee, UNKNOWN and zero requirements | PASS on the pure accounting engine. |
| Backend Auth-to-SQL append | PASS with mock provider response plus real embedded SQL. No live Supabase authentication was attempted. |
| Migration checksum apply/reapply and rejection of changed history | PASS. This is empty-schema application/reapplication, not V1.1 data upgrade. |
| Standalone exported-bundle verifier | PASS, exit 0, synthetic records only. |

Additional local checks: all JavaScript modules passed `node --check`; schema regeneration was byte-identical; original/copy baseline equality and marketing preservation passed. Evidence is reproducible through README commands. An initial test query sorted text sequences lexicographically; it was corrected to numeric ordering. No SQL/hash defect was found in that failure. Final TAP contains the successful run.

## Blocked and unverified acceptance

| Check | Status / missing prerequisite |
| --- | --- |
| PostgreSQL 16 migrations and multi-session ledger/bed races | **BLOCKED**: no native PostgreSQL 16 server or approved local connection. `evidence/native-postgres.json` records exit 2 and zero checks. The supplied runner exercises 32 appends across up to 10 sessions and a conflicting assignment race when an empty local test database is available. |
| Hosted Supabase Auth, MFA, JWT/PostgREST integration, production role/function ownership | **BLOCKED**: no configured test project or credentials. Local claims are test fixtures, not authenticated real people. |
| V1.1-to-V1.2 data migration and rollback/forward-fix rehearsal | **BLOCKED**: no V1.1 database or source supplied. No claim of upgrade compatibility. |
| S3 Object Lock version/retention reads, RFC3161 signature/trust-chain verification, missing-receipt operational alert | **BLOCKED**: no approved infrastructure/retention schedule or external adapters. No Object Lock activation or live archival upload occurred. |
| KMS/HSM signing, key rotation/revocation and external checkpoint publication | **BLOCKED**: no managed key infrastructure. Demo keys are ephemeral and discarded; only their public key is saved. |
| Full role matrix, privileged-read/export audit coupling and atomic audit coupling for every business mutation | **NOT COMPLETE**: more service-layer integration and acceptance tests required before production use. RLS foundation and append API are delivered; no claim that every direct permitted domain write automatically emits a canonical event. |
| Physical SOS, gateway UPS/WAN failure, scheduled coverage alerts, PWA/kiosk and disaster recovery field tests | **OUTSIDE PHASE 1**: later-phase software/hardware and deployment environment required. |

## CIC review findings and requested decisions

1. Review the additive facility/membership model, role matrix, one-facility identity constraint and confidential complaint routing. Provisioning must be independent of client writes.
2. Review security-definer ownership and dedicated backend login provisioning. `vv_writer` must never be granted to `authenticated`, an end-user login, or a browser connection. Database administrators can bypass application controls; independently verified anchoring remains essential.
3. Approve or revise the v1 signed envelope, domain separator, global chain/custodian export model and terminal checkpoint trust process. Signatures attest the service's authenticated-actor assertion; they are not personal actor signatures.
4. Supply an approved local PostgreSQL 16/Supabase test environment to execute blocked tests, without deploying to production or spending externally.
5. Approve record-class retention and managed-key/TSA/storage choices before implementing or activating irreversible retention. No legal admissibility assertion is made.

These are review items, not assertions of approval. All requested Phase 1 local artifacts are available for inspection; release acceptance remains conditional on the blocked and incomplete checks above.

## Changes and restrictions

Only the isolated project directory and Git feature-branch state were added. Downloaded npm dependencies and cache stay inside the project and are ignored by Git. No production deployment, remote push, external spending, destructive database operation, or merge into `main` was performed. Local negative tests attempted forbidden DELETE operations against ephemeral test records; the database rejected them. No destructive migration or data reset was executed. No other agent or external reviewer was contacted.

The complete file inventory, sizes and SHA-256 hashes are in `FILE-MANIFEST.json` and `SHA256SUMS.txt`. Those sidecars exclude themselves from the per-file manifest to avoid circular hashing; `SHA256SUMS.txt` additionally hashes `FILE-MANIFEST.json`. Dependency directories/caches are excluded; `package-lock.json` pins dependency integrity. Verify with `node scripts/manifest.mjs --check`.

## Primary technical references

- [RFC 8785 — JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785)
- [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html)
- [Supabase — Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
