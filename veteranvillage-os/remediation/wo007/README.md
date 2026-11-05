# Work order 007 — round-two audit package

Baseline: d321848. Start with CIC-VERIFICATION.md, audit-package.json, and claude-input/. The user-directed Downloads folder contained eight audit 006 artifacts: complete probe findings/source, proposed 005, patch verification/source/results, populated upgrade verification/source/results, and the Linux runner. All were read and archived verbatim. No separate narrative document was present; none is invented here.

Migrations 001–004, authoritative JSON, root historical manifests/evidence and every WO005 report are frozen. Only the new 005 is added. Current hashes are under this WO007 directory, not the historical manifests. No production deployment, push, merge, spending, or real resident data.

From the project root (Node 24, Python 3, Windows x64):

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund --cache .npm-cache
npm.cmd run test:wo007:native
npm.cmd run test:wo007
node scripts/wo007-native.mjs scripts/wo007-baseline-probes.mjs
node scripts/wo007-manifest.mjs
node scripts/wo007-manifest.mjs --check
```

Do not run native and embedded suites concurrently on a memory/disk constrained machine. The native runner creates only new loopback PostgreSQL 16.15 clusters under ignored .wo007-runtime. Bootstrap provisions test roles/extensions; application migrations and SQL use NOSUPERUSER/NOBYPASSRLS vv_owner and a restricted native vv_test_runner login. Each server is stopped, the absolute disposable path is verified, then only that new stopped directory is removed. No older work-order cache or operator database is cleaned. Raw results remain in this directory.

The embedded runner uses one file per process, with PGlite NodeFS disk backing, reduced shared buffers and a constrained compilation/heap configuration. Its temporary direct-child paths are validated and removed after the child exits. Individual raw TAP files are under embedded/; JSON reports retain each exit code and count. Initialization errors and native-only skips are not passing database tests. Native-only race tests run separately on PostgreSQL 16.

The native baseline script explicitly loads migrations 001–004 and baseline coverage source from d321848, then tests the supplied proposal separately on a disposable copy. Its reports identify original R1/R2/R3 behavior and the proposal's NULL initial-state edge. It never applies candidate 005 to the original repository/database. The populated-upgrade test runs the original d321848 migration runner extracted from Git, creates synthetic existing data, then applies current 005 and compares every existing domain row and all four prior checksums.

Read native-results.json and embedded-results.json for actual acceptance status. Resource-limited attempts are retained under resource-attempt/. Neither a crashed embedded worker nor a skipped native test is treated as passing. Hosted Supabase, real Auth/MFA, field SOS, external anchoring and the prior open privacy/idempotency/trust findings remain outside this local acceptance.

The original proposed SQL is preserved under claude-input/005_clock_integrity.sql. Candidate migrations/005_clock_integrity.sql intentionally adds NULL-safe state validation, real row-version serialization, post-lock ordering, chronology/legacy ambiguity handling, protected revision grants and coverage-role freezing. Those differences are documented in ADR-003 and the CIC report.
