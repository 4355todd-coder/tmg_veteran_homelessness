# CIC verification — Work Order 009

Baseline `0d8e1de9586dac6244a4a30228c3372bbe5b951b` on `feature/veteranvillage-phase1`. This is a partial delivery for CIC review. All test fixtures were synthetic.

## N2 and clock event permissions

Coverage uses the earlier of the clock-out and the scheduled end plus configured grace. The excluded tail is uncertain until the recorded clock-out. An old clock-in outside the schedule's start grace remains ineligible even after it is closed. Verified replacement staffing can still meet the requirement. For a closed shift, paid-minute accounting continues to use the recorded interval and its unpaid breaks.

Three N2 regressions failed against the baseline coverage implementation and passed against the updated implementation. They cover a clock-out days after the scheduled end, the boundary between covered time, uncertain time, and a gap, and an old clock-in against a relabeled schedule. The boundary test also checks independent replacement staffing and paid minutes.

The role matrix exercises `staff_clock_events` for nine principals. It verifies facility-scoped reads and writes, own-event access, the MFA requirement, rejection of admin clock-ins on behalf of another employee, and denial of updates and deletes.

## Test evidence

| Run | Passed | Failed | Skipped | Evidence |
| --- | ---: | ---: | ---: | --- |
| N2 regressions against baseline | 0 | 3 expected | 0 | `n2-baseline.tap` |
| Focused coverage and clock events | 13 | 0 | 0 | `coverage-and-clock-events.tap` |
| Native PostgreSQL 16.15 | 40 | 0 | 0 | `native-results.json` and `native-*.tap` |
| Embedded PGlite 0.5.15, PostgreSQL 18.6 | 59 | 0 | 4 native-only | `embedded-results.json` and `embedded/*.tap` |

Native database suites used disposable loopback clusters with `vv_owner` as database owner and neither superuser nor BYPASSRLS privileges. The four embedded skips were the ledger concurrency test and three clock event race tests. All four passed in the native run. The embedded run had zero initialization blockers.

For the focused rerun, use `node --test test/coverage.test.mjs test/clock-events.test.mjs` from the VeteranVillage-OS project directory. The full runs reused the existing Work Order 007 harness in local copies with the evidence output redirected to `remediation/wo009`. For native, use the suite list in `scripts/wo007-native.mjs`. For embedded, use the per-file test loop at the start of `scripts/wo007-evidence.mjs` and the command flags in `embedded-results.json`. Use a fresh evidence directory for a subsequent run. The native JSON records the database owner and cleanup results for each suite.

## N1 blocker

Claude Audit 008, its supporting evidence, and the tested migration 006 were unavailable. N1 implementation and regression verification remain pending those inputs. Both database suites tested migrations 001–005. The original migrations, authoritative JSON, and prior evidence were verified against the baseline.

## N3 legacy corrections — design for review

The following is a preliminary design based on the existing clock model. Audit 008 is needed to confirm the scope and acceptance criteria for N3.

Keep ambiguous legacy events in the immutable stream and treat the corresponding coverage as unverified. Model a correction as a separately authorized, append-only adjudication linked to the original facility, shift, and event IDs, with the actor, reason, and supporting evidence recorded. Derive any corrected projection deterministically from accepted adjudications. Specify how conflicting concurrent corrections and retries are resolved. Require explicit evidence of presence before any correction converts uncertain historical time into staffing coverage.
