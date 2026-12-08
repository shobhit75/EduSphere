# Assessment lifecycle, completion rules, and certificates

This document describes how assessment versioning, attempt deadlines, required assessment outcomes, course completion, and certificate issuance work together.

## Assessment version copy-forward

- `POST /api/v1/assessments/courses/:courseId` creates and publishes version 1.
- `POST /api/v1/assessments/courses/:courseId/:assessmentId/versions` creates the next **unpublished draft** for an assessment in the current published course version.
- The copy-forward endpoint locks the assessment record, increments `version_number`, clones quiz questions/options or assignment rubric criteria, and can override `attemptLimit`, `passMark`, `timeLimitMinutes`, and `requiredForCompletion`.
- `GET` and `PUT /api/v1/assessments/courses/:courseId/:assessmentId/versions/:versionId` retrieve and edit a draft. The update replaces its question/options or rubric content and assessment rules in one transaction. Only unpublished versions with no learner attempts can be edited.
- `POST /api/v1/assessments/courses/:courseId/:assessmentId/versions/:versionId/publish` validates the latest draft and publishes it. Published versions are immutable.
- Learners and completion evaluation continue to use the latest published version while a draft exists. The manager list returns the latest published version plus draft metadata.
- Existing `assessment_attempts.assessment_version_id` values are never rewritten. Attempts already started on an older version remain pinned to it, but no new attempt can start on that version after a newer one is published.

## Server-enforced attempt deadlines

`timeLimitMinutes` is stored on `assessment_versions`. The deadline is calculated as `assessment_attempts.started_at + timeLimitMinutes` and returned as `expiresAt` by the learner attempt endpoint.

The server checks the deadline on both `GET /api/v1/assessments/attempts/:attemptId` and `POST /api/v1/assessments/attempts/:attemptId/submit`. When an in-progress attempt is past its deadline, its state changes to `voided` with `submitted_at` set. A submission after the deadline is rejected with `ATTEMPT_EXPIRED`. A voided attempt still consumes one of the configured attempts. The UI displays a countdown, but the API remains authoritative.

## Course completion

An enrollment is completed only when:

1. The pinned course version contains at least one lesson and every lesson has a `lesson_progress` row with `status = completed`.
2. For each assessment in that course version, the latest published assessment version is inspected. If its `required_for_completion` flag is true, the learner must have at least one attempt for that exact version with `status = graded` and `passed = true`.

Older versions do not remain separate requirements after a newer version is published. If the latest version changes the required flag to false, that assessment is no longer a completion requirement. If a later grade revision changes the only passing attempt to fail, completion is reopened.

## Certificate eligibility, issuance, and revocation

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/v1/certificates/enrollments/:enrollmentId/eligibility` | Learner-only, owner-scoped calculation of completion and certificate status |
| POST | `/api/v1/certificates/enrollments/:enrollmentId/issue` | Learner-only, owner-scoped, trusted-origin issuance; idempotent for the enrollment |
| GET | `/api/v1/certificates/verify/:certificateNumber` | Public verification of number, course/learner snapshot, issue date, and validity |

Issuance requires server-calculated completion. The database permits one certificate row per enrollment; repeating the issue request returns the existing certificate. The snapshot freezes the learner name, course title/slug, course version, and completion time. The current flow is learner-triggered, so `issued_by` is null.

If a later grade revision invalidates a required assessment pass, the completion evaluator reopens the enrollment and writes `revoked_at` on the existing certificate. The public verify endpoint then returns `valid: false`. A revoked certificate cannot yet be reissued; there is no PDF generation, digital signature, or external credential provider integration.

## Migration

`packages/database/drizzle/migrations/0002_assessment_completion.sql` adds `assessment_versions.required_for_completion BOOLEAN NOT NULL DEFAULT false` and a supporting partial index. Attempt deadlines use the existing `started_at` field and do not require a deadline-column migration.

## Verification coverage

The assessment integration suite tests editable draft copy-forward, learner invisibility before publication, continued use of the prior published version during drafting, edited content publication, published-version immutability, attempt version pinning, required flag persistence, deadline expiry, voiding and attempt consumption, lesson-plus-assessment completion, passing retakes, certificate idempotency/public verification, and certificate revocation after regrading. Windows browser walkthrough and Playwright E2E remain pending.

## CI verification

GitHub Actions run #28 passed the lifecycle implementation: 22/22 Express API integration tests (9 authentication, 5 course, 2 learning, 6 assessment), production builds, TypeScript, migration 0002 and repeatability, seed repeatability, FastAPI tests, and Express/PostgreSQL readiness. Windows browser walkthrough and Playwright E2E remain pending.
