# Phase 1 architectural additions — recorded before implementation

Status: isolated development implementation authorized by CIC; final authority Todd M. Swain. Independent CIC review: DICK. No production release, merge, spending, or irreversible retention activation authorized.

## Baseline and isolation

The 48,551-byte V1.2.0 JSON with SHA-256 `a9bb873b5213592e3023c968b37952c5f40cc75048cc611096165e7f5b0c5723` is authoritative and is copied byte-for-byte into `baseline/`. This document supplements it; it does not rewrite it. All artifacts live under `veteranvillage-os/` on `feature/veteranvillage-phase1`. Marketing assets are untouched. No frontend or deployment is part of Phase 1.

## Facility model and schema

Preserve all 25 specified domain tables and columns. Add `vv_private.facilities` and `vv_private.memberships` as infrastructure tables. Every domain table receives `facility_id NOT NULL`; all domain references become composite `(facility_id, referenced_id)` foreign keys to prevent cross-facility references even for privileged writers. Baseline global unique identifiers remain global. Infrastructure membership maps a Supabase `auth.users` subject to a facility, approved role, active flag, and optional resident ID. Only a trusted provisioning administrator can write memberships or staff identity rows. Roles and facilities never come from user-editable JWT metadata.

Use the separate `vv` domain schema. PostgreSQL 16 and Supabase Auth are the target; an embedded PostgreSQL compatibility harness may be used if available, but cannot establish PostgreSQL 16 or hosted Supabase acceptance. No PostGIS needed in Phase 1: no coordinates are stored. All times use UTC instants.

## Authentication and authorization

Supabase remains the identity provider. Server code validates bearer sessions through `/auth/v1/user` over HTTPS, then checks MFA assurance for staff through a trusted session response/JWT binding. No passwords or custom token issuer are implemented. Database policies use Supabase `auth.uid()` and `auth.jwt()` only behind its authenticated gateway; raw database users must never be allowed to set arbitrary request claims. Staff policies require `aal2`; resident access requires an active resident membership and matching resident ID. Local SQL auth fixtures are explicitly not real authentication.

Enable and force RLS on every domain table; default deny; anonymous users receive no access. Staff reads/writes follow an explicit role matrix. Residents may read only their own permitted service records and facility agency events; consequential writes go through the future authenticated service layer. No direct application DELETE or TRUNCATE. No direct self-promotion or facility reassignment. Confidential feedback is limited to its resident author and independently assigned AUDITOR membership, with a complaint-subject exclusion. Ledger reads/exports are restricted to AUDITOR/SUPER_ADMIN with MFA. Membership provisioning is out-of-band and audited operationally; never exposed as a client RPC.

## Ledger protocol

Use a pinned RFC 8785 library, with strict rejection of unsupported values, malformed Unicode, duplicate object keys at ingestion, and noncanonical stored bytes. Envelope v1 binds facility, record UUID, timestamp, authenticated actor, actor role, event category, target resident, amendment reference/reason, sequence, previous hash, payload, and signing key ID. A trusted writer supplies this metadata; database checks it against the current authenticated staff identity.

Serialize appends in one database transaction with an advisory transaction lock and a restricted writer function. Choose contiguous explicit BIGINT sequence numbers under that lock (override baseline identity allocation only in the function); rolled-back transactions consume no ledger number. The domain separator is UTF-8 `VeteranVillage-OS:ledger:v1\0`. Store a detached Ed25519 signature over the canonical unsigned envelope in the baseline `actor_signature_token` column, and hash the full signed canonical envelope using previous hash bytes and the domain separator. This is a service attestation of the authenticated actor, not a claim that each actor personally owns the service key. Development uses ephemeral keys only; production KMS/HSM custody remains unimplemented and blocked.

The database validates hash continuity, envelope/column binding, and sequence under lock. Independent Node verifier validates canonical bytes, signatures against separately trusted public keys, sequence continuity, facility boundaries, and amendments. Database pgcrypto is not required: PostgreSQL's built-in `sha256(bytea)` computes hashes. SQL cannot independently validate JCS/Ed25519 without an extension; the trusted service validates before append and independent verification is mandatory. Direct table INSERT is revoked. Owners/superusers remain an administrative trust boundary and require external anchoring.

## Evidence and archive boundary

Service boundary refinement before implementation: introduce a NOLOGIN/NOBYPASSRLS `vv_writer` role. Only a dedicated server login granted membership by a provisioning administrator may assume it. Revoke ledger RPCs from `authenticated` and grant them only to `vv_writer`: browsers cannot inject unsigned/noncanonical bytes. The service validates the bearer token, sets transaction-local verified identity, derives actor metadata from a restricted function, signs, and appends. No service login/password is created in this repository. This requires a trusted backend, not a public Supabase RPC. Embedded tests use explicit synthetic role assumption; real provider identity remains blocked.

Append-only archive receipts are separate from ledger records. Build deterministic Merkle roots/proofs and a verifier that fails closed for missing receipts or unverified external evidence. Local receipt metadata is never proof of S3 retention or RFC3161 authenticity. Do not activate Object Lock, contact paid providers, fabricate TSA tokens, or label an unverified package externally anchored. Real S3 version/retention reads, independent TSA chain validation, and managed signing keys are blocked pending approved infrastructure and retention decisions.

## Coverage accounting

Implement a pure interval engine: actual clocked work only, subtract union of all breaks from availability (paid or unpaid), subtract only unpaid breaks from paid work, clip to actual shifts and query window, deduplicate overlapping intervals for the same employee, handle midnight/DST through UTC instants, support explicit replacement staff and explicit zero requirements. Unconfigured intervals return UNKNOWN, not covered. Overlapping contradictory requirements fail closed. A scheduled worker and alert dispatch belong to Phase 2.

## Validation and rollback

Before implementing overlap enforcement, use PostgreSQL `btree_gist` exclusion constraints for bed/resident intervals and staff schedules. These enforce multi-session conflicts at the database index level; advisory-lock triggers alone are insufficient evidence. Add a restricted chain-head function returning only next sequence and opaque previous hash for an authenticated MFA staff writer. Global-chain full verification requires a separately authorized custodian export across facilities; ordinary facility RLS reads cannot form a complete global proof.

Run dependency-free/unit tests, RFC vectors, signature/tamper tests, coverage tests, artifact/baseline integrity checks, and real SQL integration where infrastructure permits. Keep embedded SQL, real PostgreSQL 16 multi-connection races, and hosted Supabase tests separately identified. Never count a skipped test as passing. Only additive migrations are supplied; rollback is application disablement and reviewed forward fixes, never dropping data or immutable objects. Reapplying an already applied migration is handled by a migration runner with checksum history, not destructive SQL resets.

## Sources consulted

- RFC 8785: https://www.rfc-editor.org/rfc/rfc8785
- PostgreSQL 16 row security: https://www.postgresql.org/docs/16/ddl-rowsecurity.html
- Supabase RLS/Auth integration: https://supabase.com/docs/guides/database/postgres/row-level-security

These additions remain subject to CIC review. Known production gaps must be listed in the final verification report.
