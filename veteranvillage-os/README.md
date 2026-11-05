# VeteranVillage-OS V1.2.0 — isolated Phase 1

**Current work order 007:** use [the round-two review package](remediation/wo007/README.md), `npm.cmd run test:wo007`, `npm.cmd run test:wo007:native`, and `node scripts/wo007-manifest.mjs --check`. Earlier evidence and migration files 001–004 are frozen. The `evidence` npm alias now targets only WO007. Historical reproduction commands below must not overwrite prior reports.

**Work order 005 update:** security remediation and current reproduction instructions are in [the WO005 review package](remediation/wo005/README.md) and [new CIC report](remediation/wo005/CIC-VERIFICATION.md). Use `npm.cmd run test:wo005`, `npm.cmd run test:wo005:native`, and `node scripts/wo005-manifest.mjs --check`. The historical `evidence/`, root `FILE-MANIFEST.json` and root `SHA256SUMS.txt` are frozen baseline artifacts. Do not regenerate them using the legacy scripts. The instructions below describe the original 31464de baseline; migration 004 and ADR-002 supersede their security assumptions. The `evidence` npm alias now writes only to the WO005 directory.

Development artifacts for CIC review. Todd M. Swain retains final approval; DICK provides independent CIC oversight. No production deployment, paid resource, merge, or destructive database migration is included.

Start with [architectural additions](docs/ADR-001-phase1.md), then [CIC verification](docs/CIC-VERIFICATION.md). The baseline is byte-identical to the authoritative file. Existing WEB_HIVE marketing assets are outside this directory and untouched.

## Reproduce available tests

Requires Node 24+ and npm. From this directory:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund --cache .npm-cache
npm.cmd test
npm.cmd run evidence
python scripts/check-artifacts.py
node scripts/manifest.mjs
node scripts/manifest.mjs --check
```

`evidence` captures TAP, JSON results, blocked native tests, baseline/marketing integrity, a synthetic signed bundle, and verifier output. Evidence regeneration produces new ephemeral keys and synthetic IDs, so artifact hashes change; regenerate the manifest afterwards. No private keys are persisted. The sample public key and checkpoint are demonstration fixtures, not externally trusted proof.

Verify a bundle independently:

```powershell
node scripts/verify.mjs evidence/demo-bundle.json evidence/demo-trusted-keys.json evidence/demo-checkpoint.json
```

The verifier requires separately trusted public keys and terminal checkpoint. A valid local chain does not prove external archiving or legal admissibility.

## Native PostgreSQL 16 acceptance

`npm.cmd run test:postgres` exits **2 (BLOCKED)** unless explicitly configured for a fresh, empty, loopback PostgreSQL 16 development database named `vv_phase1_test` or `vv_phase1_test_<suffix>`. Supply `VV_DEV_DATABASE_URL` through your local secret mechanism and set `VV_ALLOW_DEV_DATABASE=1`. No credentials are provided or logged. This script creates synthetic `auth` fixtures, migrations, and records; it never deletes existing data. It refuses a database containing `auth` or `vv`. It leaves development records in place. Use a fresh database/cluster for another run; do not drop existing work to satisfy the runner.

This suite tests clean migration/reapplication, 32 signed appends across up to 10 independent sessions, SQL-vs-Node hash/byte equality, and a two-session conflicting bed assignment. It cannot substitute for hosted Supabase tests.

The migration runner (`node scripts/migrate.mjs`) also restricts targets to loopback development databases. It assumes Supabase-compatible `auth.users`, `auth.uid()`, `auth.jwt()`, and an `authenticated` role already exist. It applies all pending DDL and checksum history in one transaction. It requires a trusted migration administrator with role/extension creation privileges. No destructive down migration is supplied. V1.1 data upgrade remains blocked because no V1.1 database/source was supplied.

## Backend integration and security boundary

- `src/service.mjs` validates the exact bearer token with Supabase Auth, requires staff MFA, establishes transaction-local claims, derives staff identity from database memberships, and appends signed events. `src/auth.mjs` does not implement signup, passwords, an identity provider, or UI.
- `vv_private.facilities` and `memberships` are provisioned by a trusted administrator. Membership role and staff role must agree. Residents must match both membership and resident Auth identity. No client self-enrollment or role assignment is allowed.
- `vv_writer` has NOLOGIN/NOBYPASSRLS. A dedicated backend login must be provisioned separately and granted this role. Never give its credentials or role membership to browser clients, residents, or `authenticated`. Do not use a superuser connection for the running app.
- SQL security-definer helpers are owned by the trusted migration administrator; this owner must be able to read the forced-RLS identity tables. Administrators, function owners, and superusers are an explicit trust boundary. Review function ownership/grants before any deployment.
- Only the backend writer may call ledger functions. SQL verifies identity, hash, sequence, and envelope/column binding; the service and independent verifier enforce JCS and Ed25519. Do not expose raw writer SQL as a client RPC. Never let untrusted clients set database JWT GUCs.
- Global ledger ordering is deliberate. Facility auditors see only authorized rows and cannot reconstruct the full global chain alone. A complete export requires an independently authorized custodian workflow, which is outside this phase.
- Domain CRUD policies are a Phase 1 database foundation. Full resident workflows, automatic audit coupling for every business mutation, consent-gated geofence ingestion, scheduled coverage alerts, kiosk/PWA, and physical SOS hardware belong to later phases and are not claimed complete.
- No external Object Lock/TSA/KMS adapter is activated. `verifyArchive` checks a trusted external-verifier adapter contract; simulated positive adapter tests are not external verification. The receipt table has no application insert grant until that worker is approved.

## Files

- `baseline/`: exact authoritative JSON.
- `docs/`: decisions, role boundaries, CIC findings and release blockers.
- `migrations/`: additive schema, RLS, writer functions, exclusion constraints.
- `src/`: authentication, trusted writer, canonicalization, verification, Merkle and coverage modules.
- `test/`: real embedded SQL tests plus cryptographic, authentication-contract and coverage tests.
- `scripts/`: schema generation, migration/native test runners, verification and evidence tools.
- `evidence/`: actual local results and explicitly synthetic demonstration records.
- `FILE-MANIFEST.json`, `SHA256SUMS.txt`: file inventory, byte counts and hashes. Dependency versions and registry integrity hashes are pinned in `package-lock.json`; downloaded dependencies/caches are excluded.

The schema generator is reproducible with Python 3: `python scripts/generate-schema.py`. It verifies the baseline hash before generating `001_schema.sql`. Regenerate evidence and hashes after any reviewed change.
