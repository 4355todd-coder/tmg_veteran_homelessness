# TMG Veterans Ledger — revised build design

Version 1.0 · October 19, 2026 · Publication requires owner approval

## Mission

A veteran-controlled documentation and accountability platform supporting permanent, stable housing. Veterans' firsthand accounts carry evidentiary weight. Success is housing secured and sustained, not traffic, posts, shelter placements, or AI activity.

## Trust and evidence

- Verify veteran status separately from the accuracy of each claim. A veteran badge signifies reviewed service documentation only.
- Label firsthand accounts, attached supporting documents, corroboration, and authenticated agency responses separately. A response entered by an account holder is explicitly labeled as such.
- Keep accounts in the veteran's own words. Corrections retain the original and timestamps. No AI-invented facts.
- Permit profanity. Address threats, exposed personal information, harassment, and fabricated identities through documented human review and an appeal route.
- Do not make public factual findings about named people through automated clustering. Public reporting stays at office/behavior level after review.

## Adults and accessibility

Session age gate with Enter and Leave; registration requires an affirmative 18+ declaration. This is self-attestation, not identity-based age verification. Essential flows support text and keyboard access. Use visible labels and text statuses alongside color. No mandatory microphone, email address, or smartphone for eventual access.

## Private records

Timeline entry: event date, office/role, firsthand text, tags, optional documents, creation timestamp, corrections, recorded response, source label. Where a precise event date is unknown, the account can explain the approximation; structured date ranges are a subsequent schema extension.

All records start private. No public timeline links. Sharing is a separate, explicit grant of selected entry text to an existing account; read only, revocable, with document access excluded in v1. Grants bind to immutable account IDs, not reusable usernames. Shared text can be copied by its recipient; revocation prevents future access, not retention of previously read material.

Housing program milestones are personal organizers, not eligibility decisions or promises of service. HUD-VASH and SSVF links point to official VA information. Track dated progress and stalled steps separately for each program. Permanent housing outcome is explicitly self-reported until verified by a human; shelter stays do not count.

## Identity documents and sensitive data

No password vault. No collection of SSNs or claim numbers in v1. Tell users to redact unnecessary identifiers. Verification intake remains off until there is an authorized reviewer, retention policy, and secure review workflow. Never self-issue veteran badges. Intended production verification: designated reviewers receive minimum necessary evidence; delete source documents after review within a defined retention period; retain only decision, method, reviewer, and time. Support correction and appeal.

Local build: salted scrypt account passwords; random expiring server sessions; HttpOnly/SameSite cookies; origin and CSRF checks; owner-scoped document retrieval; encrypted record payloads and attachments with Fernet authenticated encryption. The encryption key is stored alongside local data and is not protection against full compromise of the computer. Production needs managed keys, TLS, Secure cookies, protected backups, malware scanning, operational monitoring, and a production server.

Recovery uses a one-time-displayed high-entropy code; only its digest is stored. Successful recovery rotates the code and invalidates older sessions. No recovery by caller ID or access to an old phone number alone.

## Authority and AI

Storage, advocate sharing, AI assistance, and pattern analysis have independent permissions. Private means no AI access unless the veteran explicitly authorizes a specific subset for a specific task.

Every future AI task must specify purpose, provider, selected inputs, permitted action, duration, and revocation. Default is a single task. Standing permission may prepare drafts in a bounded scope; it must never authorize publication or message sending. Show exactly what will be saved, shared, published, or sent and obtain explicit confirmation of that action. Refuse out-of-scope requests. Retain a veteran-visible action record without logging sensitive prompts indiscriminately.

Providers are interchangeable. Grok is not a requirement. This build uses no AI provider and makes no AI network calls. Letter generation is an editable deterministic template. No artificial conversation transcript is shown.

## Voice and telephone

Future voice: push-to-talk first, explicit microphone permission, visible recording state, accessible text alternative, readback and confirmation before saving. No background listening or wake phrase initially.

Future phone: configured telephony provider, registered account plus independent secret/challenge, rate limits, shared-phone protections, discreet readback, reset/revocation, and human fallback. Caller ID is not authentication. Recording, transcription, retention, and consent must be decided before activation. Distress routing is separate from documentation and must use maintained human resources; never imply the ledger is monitored for emergencies. No live phone service is simulated in v1.

## Pattern analysis

Off by default. Consent is revocable and never implied by account verification or advocate sharing. This build stores consent only; no processing or public statistics run.

Before activation: minimize fields; derive sanitized office/behavior categories without publishing individual dates, names, rare circumstances, county combinations, or timeline links. Exclude source documents. Distinguish report counts from unique verified participating accounts. Deduplicate appropriately. Suppress cohorts below 10 unique participants; treat 10 as a starting minimum, not an anonymity guarantee. Evaluate combination and repeated-query disclosure, use coarser time/location categories, and apply human review. Remove revoked inputs from subsequent calculations and disclose that previously published aggregates cannot be recalled from external copies.

No named-person clusters in the first production release. No automated accusations or misconduct determinations.

## Directory and immediate support

Seed official VA program resources and a VA location finder. Do not invent local phone numbers, hours, availability, wait times, or eligibility criteria. Local directory expansion requires source and last-checked date per contact. Same-night safety resources remain accessible without replacing the permanent-housing mission.

## Accountability and deletion

Veterans can inspect action history, download records and evidence, revoke grants, and delete their account. Entry corrections are preserved while an account exists. Account deletion removes active local records and attachments, not external exports or prior recipient copies. Production must document backup expiry and exception handling before accepting real data. Owner and operator access must be explicitly scoped and audited.

## Implemented local scope

Working: registration, sign-in/out, recovery, private accounts, encrypted persistent records, event dates, timeline search, suggested tags, correction history, document uploads/downloads, account-holder-recorded agency responses, selected-entry advocate access and revocation, program tracking, self-reported housing outcome, editable letter drafts/downloads, JSON export, independent pattern-consent preference, action history, and account deletion.

Not connected or implemented: human verification intake/review; real AI assistance; live phone/SMS; microphone transcription; email delivery/address verification; public pattern aggregation; public discussions; local shelter inventory; staff moderation/appeals console; production hosting and operational controls. These require further implementation and/or external service configuration. No publication approval is requested until a deployable production candidate exists.

## Release sequence and acceptance

1. Local review (this delivery): evaluate core flows using fictional records, run automated tests, complete visual browser review when browser tooling is available.
2. Production preparation: select hosting and adapt the Python service to that environment; add production identity/recovery, operator roles, review workflows, managed encryption, monitoring, backups, retention, abuse handling, and accessibility/security review. Sites hosting requires porting the backend to its supported Worker runtime; the current Python server cannot deploy there unchanged.
3. Configure and test actual verification, AI, and phone providers independently. Keep unused services off. Require end-to-end tests with explicit action confirmation and revocation.
4. Present the completed production candidate and its remaining limitations to the owner for approval. Publish only after that approval.

## Source links

Official VA resources reviewed October 19, 2026:

- https://www.va.gov/homeless/nationalcallcenter.asp
- https://department.va.gov/homeless/hud-vash/
- https://department.va.gov/homeless/supportive-services-for-veteran-families/
- https://www.va.gov/find-locations/
