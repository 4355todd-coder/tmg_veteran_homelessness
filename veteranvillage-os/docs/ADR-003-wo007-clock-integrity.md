# Work order 007 — round-two clock integrity (before implementation)

Baseline d321848. The user identified Downloads as audit 006's location. Preserve all eight supplied audit artifacts verbatim under remediation/wo007/claude-input; audit-package.json inventories every supplied file. The package includes findings/probes, proposed 005, its 13-check verification, and populated-upgrade checks. No separate narrative was present; do not claim to have read a missing document. No deployment, push, merge, spending, or real resident data. Preserve migrations 001–004 and all prior evidence/manifests.

## R1: unauthorized backdating

Use the proposed five-minute server-time freshness window for every self-recorded event, retaining 004's 120-second future bound. Only the existing distinct SUPER_ADMIN supervisor correction path can change an older effective time; ordinary employees cannot bypass freshness by choosing CORRECTION or another actor. Database recorded_at always supplies arrival time. Corrections append, never rewrite. Late clock problems require an authorized correction, not silent retroactive attendance.

## R2: sequence and concurrency

Accept only CLOCK_IN from an empty stream; CLOCK_IN/BREAK_END may lead to BREAK_START or CLOCK_OUT; BREAK_START may lead only to BREAK_END; nothing follows CLOCK_OUT except independent corrections. Explicit CASE/boolean handling avoids SQL NULL admitting an invalid initial event in the supplied proposal. Require nondecreasing effective chronology; apply authorized corrections only when they preserve neighbors' chronology. Existing ambiguous/duplicate streams fail closed for ordinary additions and are not deleted/repaired automatically.

Add a protected clock_event_revision counter to the scheduled shift. A definer-trigger UPDATE of that row serializes inserts and makes concurrent REPEATABLE READ/SERIALIZABLE stale snapshots abort, instead of accepting duplicates. Row locks without a row version change are insufficient evidence at those isolation levels. Allocate event_number again inside the trigger after the lock (identity defaults can be allocated before a BEFORE trigger), preserving commit order within a shift. Gaps in clock event numbers are acceptable; no existing event number changes. Clients cannot supply or update the revision or identity fields. Rollbacks undo state changes.

## R3: schedules cannot conceal gaps

Freeze scheduled_start, scheduled_end, staff_user_id and duty_role_title after any legacy clock or clock event; station_location and supervisor signoff remain editable. Role reassignment is frozen because it affects coverage selection. The revision update also serializes the first clock event against schedule edits. Rejecting a worked schedule change must preserve original timestamps and event history.

As defense in depth, an open clock earlier than scheduled_start minus the explicitly configured grace cannot count as present under a relabeled schedule. Report affected intervals UNKNOWN with zero actual staffing; a valid independently clocked replacement can still establish coverage. This is an uncertainty signal, not an adverse payroll or housing determination.

## Migration and evidence

Implement new 005_clock_integrity.sql only; retain the original proposed SQL as a separate input artifact. Document differences: NULL-safe initial state, actual row versioning, post-lock order allocation, chronological guards, legacy invalid-stream handling, role/employee freeze and pure-engine defense. A populated 004→005 upgrade must preserve all business/ledger bytes and 001–004 checksums, then permit valid new appends. Old test fixtures that self-clock hours late must use a timely original event plus a supervisor correction; keep the original 004 behavior as an explicit failing baseline probe.

Run embedded tests, all native PostgreSQL 16 suites under the existing no-superuser/no-bypass owner/login, the 900-operation role matrix, ledger isolation controls, and new simultaneous-clock/schedule races. Test ordinary invalid first events, duplicates/replays, each legal/illegal transition, old/future stamps, correction authorization/chronology, worked/legacy schedule protection, rollback, and overnight coverage. Native-only tests skipped in embedded runs must be executed and counted separately. Put all new outputs under remediation/wo007; never regenerate wo005 or root evidence.

Other audit findings (idempotent meals, consent ingestion, asserted backend identity, complaint intake, advisory-lock DoS, Merkle interoperability, digest provenance and explicit legacy-verifier limitations) remain separately open unless actually changed and tested. Do not infer production approval from local tests.
