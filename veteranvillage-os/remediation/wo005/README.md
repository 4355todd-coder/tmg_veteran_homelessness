# Work order 005 — review package

Authority: TMG CIC work order 005; Todd M. Swain retains final authority. DICK/CIC independent acceptance remains pending. No production deployment, push, merge, external spending, or real resident data.

Start with `CIC-VERIFICATION.md`, the preserved `CLAUDE_SECURITY_AUDIT_004.txt`, `baseline-probes.json`, and the final `embedded-results.json` / `native-results.json` plus raw TAP. Baseline commit `31464de`, migrations 001–003, original evidence/, original root manifest/hash list and authoritative JSON are unchanged. Root manifest/hash files describe the historical baseline; this directory's new manifest/hash list describes the remediated tree.

From the project root on Windows with Node 24 and Python 3:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund --cache .npm-cache
npm.cmd run test:wo005
npm.cmd run test:wo005:native
node scripts/wo005-native.mjs scripts/wo005-baseline-probes.mjs
node scripts/wo005-manifest.mjs
node scripts/wo005-manifest.mjs --check
```

The native runner uses pinned portable PostgreSQL 16.15 Windows x64 binaries. It initializes new clusters below ignored `.wo005-runtime/`, listens only on loopback, creates only synthetic test databases, and stops each server. It never connects to an operator/production database and never drops existing databases. Bootstrap uses an administrator only to provision roles, Auth fixtures, extensions and a restricted test login; application DDL and SQL run under `vv_owner` (NOSUPERUSER/NOBYPASSRLS), with a native session authenticated as `vv_test_runner` (also NOSUPERUSER/NOBYPASSRLS). The test owner has CREATEROLE solely because the immutable baseline migration creates writer roles. It is never a production application login.

Windows sandbox restrictions may block PostgreSQL's restricted process token. Run native tests in an approved local execution context. `.wo005-runtime/` contains synthetic database files/logs and is not part of the review package. No automatic recursive cleanup is performed.

Baseline probes load source and migrations directly from commit `31464de`, run against a fresh test database, recreate the eight findings and leave the original checkout/evidence untouched. C-1 is reproduced after transferring the copied baseline functions/tables to a no-bypass owner; the other baseline probes use the original tested administrative setup. Probe TRUNCATE and metadata edits apply only to synthetic copies and are rolled back.

The full Node suite includes one intentionally skipped native-only test when run with PGlite. The separate native run executes that test with real sessions. A skip is not reported as a pass. `native-attempt1/` preserves the first failed native run caused by a fixture role-assumption grant; final `native-*.tap` files and `native-results.json` are the acceptance run.

The latest runner records the exact SHA-256 of migration 004 in each result. Evidence regeneration replaces WO005 result fixtures with new ephemeral public keys/IDs and changes their hashes; regenerate the new manifest afterwards. It does not overwrite historical evidence/. No private signing or HMAC key is persisted.

Verify the new complete-column sample:

```powershell
node scripts/verify.mjs remediation/wo005/demo-bundle.json remediation/wo005/demo-public-keys.json remediation/wo005/demo-checkpoint.json
```

Original demo evidence has no complete SQL columns. It remains verifiable only with explicit `--legacy-baseline`, which returns `column_binding_verified=false`. Never use this compatibility result as evidence that database columns match. New verification defaults to mandatory complete-column comparison. Both demo checkpoints are local synthetic fixtures, not external archival proof.

For an existing development database, the checksum migration runner applies 004 after 001–003, preserving original checksums. An upgrade rehearsal is included in the tests: the original three migrations apply before 004 under the same no-bypass owner; checksum reapplication is checked. This is not a V1.1 data upgrade or hosted Supabase acceptance. No destructive down migration is supplied.
