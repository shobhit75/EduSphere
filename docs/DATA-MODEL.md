# EduSphere PostgreSQL data model

## Purpose and design choices

PostgreSQL is the authoritative store for identity, course content, enrollments, learner progress, assessment attempts, submissions, grades, certificates, notifications, and audit records.

The TypeScript backend accesses PostgreSQL through **Drizzle ORM** and the `node-postgres` driver. Drizzle keeps schema declarations typed while allowing explicit SQL constraints and reviewed SQL migrations. The checked-in SQL migration is applied by a small migration runner that records SHA-256 checksums and acquires a PostgreSQL advisory lock.

## Entity groups

### Identity and access

| Table | Responsibility |
| --- | --- |
| `users` | Account identity, normalized-email uniqueness, display name, optional password hash, account state |
| `user_roles` | Global roles; one user may hold multiple roles |
| `auth_sessions` | Hashed session-token records, expiry, revocation, and basic session metadata |

A missing `password_hash` means that an account cannot use password login until credentials are provisioned. This also allows external identity providers to be added later without treating a password as mandatory for every identity.

### Course authoring and version governance

| Table | Responsibility |
| --- | --- |
| `courses` | Stable course identity, slug, owner, visibility, soft deletion |
| `course_members` | Course-scoped instructor, author, and assessor assignments |
| `course_versions` | Versioned title, description, publication state, and creator |
| `topics` | Ordered topics inside a course version |
| `lessons` | Ordered lesson content and its content type |
| `lesson_prerequisites` | Directed prerequisite relationships between lessons |

A course is the stable container. Its content lives in `course_versions`. Publishing creates a version that learners can enroll against. After publication, application services must treat that version as immutable; edits create a new draft version. This preserves the exact content a learner was assigned.

The database checks that a lesson belongs to the same course version as its topic and prerequisites. It prevents a prerequisite from pointing to itself. The application must additionally reject prerequisite cycles; a self-reference check alone cannot detect multi-node cycles.

### Enrollment and progress

| Table | Responsibility |
| --- | --- |
| `enrollments` | Learner enrollment pinned to a specific course version |
| `lesson_progress` | Per-enrollment, per-lesson state and content position |

`enrollments` is unique per learner and course version. A learner joining a newly published course version receives a separate enrollment record. Composite foreign keys ensure that lesson progress cannot point to a lesson from a different version than the learner's enrollment.

### Assessments, submissions, and grading

| Table | Responsibility |
| --- | --- |
| `assessments` | Quiz or assignment identity attached to a course version and optionally a lesson |
| `assessment_versions` | Versioned attempt limit, pass mark, time limit, required-for-completion policy, and publication state |
| `assessment_questions` | Ordered question prompts and point values |
| `assessment_options` | Choice options; correctness is server-only data |
| `assessment_attempts` | Attempt number, state, timing, score, and idempotency key |
| `attempt_answers` | Submitted answers and automatically awarded points |
| `assignment_submissions` | Assignment text and/or private object-storage key |
| `rubric_criteria` | Version-specific grading criteria and maximum points |
| `grade_records` | Grader, revision number, score, feedback, and finality |
| `grade_rubric_scores` | Points and comments for each rubric criterion in a grade revision |

Assessment versions preserve the rules used by an existing attempt. Each attempt number is unique within an enrollment and assessment version. A partial unique index protects non-null idempotency keys against duplicate attempt creation. The attempt-limit rule must be enforced in a transaction that serializes attempt creation for the relevant enrollment and assessment version; the unique attempt-number constraint is the final duplicate guard.

Grades are append-only revisions rather than overwrites. The application determines which revision is current and updates the attempt's summarized score/status transactionally. The database prevents scores outside the declared maximum range, while the service must also validate each rubric score against its criterion's `max_points`.

Correct-answer fields in `assessment_options` must never be included in learner-facing API responses before the attempt is closed and the grading policy allows review.

### Certificates and platform operations

| Table | Responsibility |
| --- | --- |
| `certificates` | One issued certificate per enrollment, unique certificate number, issue/revocation time, frozen identity/course snapshot |
| `notifications` | In-app/email delivery state and deduplication key |
| `audit_logs` | Security- and business-relevant actor/action/entity history |
| `outbox_events` | Transactional outbox for reliable background processing |

Certificate eligibility is calculated by the application from persisted enrollment, lesson progress, and passing graded attempts for the latest published assessment versions marked `required_for_completion`. A learner cannot set eligibility or issue a certificate by changing browser state. The certificate row is inserted only after the server confirms that the enrollment is completed. If a later regrade invalidates a required assessment pass, completion is reopened and the certificate is revoked.

The outbox event is written in the same database transaction as the business change it describes. A worker can then deliver the event with retry and deduplication controls. Redis is a transport/cache layer, not the authoritative record of whether an action happened.

## Relationship diagram

See [ERD.md](ERD.md) for the Mermaid entity-relationship diagram.

## Integrity rules

1. Email and course slugs are unique case-insensitively.
2. A course version number is unique within its course.
3. Topic and lesson positions are positive and unique in their parent scope.
4. A lesson's topic and prerequisites belong to the same course version.
5. Enrollment identifies a single learner, course, and pinned course version.
6. A unique `(id, course_version_id)` enrollment key supports composite foreign keys that enforce version consistency.
7. Progress links to a lesson in that enrollment's course version.
8. Assessment versions belong to the same course version as their assessment.
9. Attempts link to an enrollment and assessment version from the same course version.
10. Attempt numbers are unique per enrollment and assessment version.
11. Repeated attempt-creation requests are guarded by an idempotency key.
12. Answer rows must refer to a question in the attempt's assessment version.
13. Grade revisions are unique per attempt and revision number.
14. Rubric scores must use criteria from the same assessment version as the grade.
15. Certificates are unique per enrollment and retain a snapshot of the issued details.

## Index strategy

Indexes are attached to expected product access paths:
- Case-insensitive lookup for user email and course slug.
- Role lookup and course-membership lookup.
- Course owner + updated-time listings and visibility catalog filters.
- Version/course lookups and ordered topic/lesson traversal.
- Learner enrollment by status and course enrollment by status.
- Lesson progress by enrollment and state.
- Assessment order within a course version.
- Attempt lookup by enrollment and state.
- Notification inbox by user, state, and creation time.
- Audit history by entity or actor.
- Pending outbox work by creation time.

These are initial indexes based on anticipated access patterns. We will validate and refine them using query plans and representative data rather than claiming performance without measurements.

## Deletion and retention

- Course deletion is soft deletion through `courses.deleted_at`; it does not erase learning history.
- Users referenced by course ownership, grading, or enrollment cannot be hard-deleted while dependent records remain.
- Sessions and notifications may cascade with user removal, but routine account closure should be a status/anonymization workflow, not a broad cascade.
- Course content rows may be removed only while no retained enrollment/progress/attempt/certificate record depends on them. Published versions should be retained.

## Transaction and concurrency boundaries

- **Enrollment:** pin the currently published `course_version_id` and insert enrollment in one transaction.
- **Attempt start:** lock the enrollment row (or a stable enrollment/assessment key) in a transaction, count valid attempts, verify limit and eligibility, then insert the next attempt number and idempotency key.
- **Answer submission:** accept writes only while the attempt is `in_progress`; final submission and status transition occur atomically.
- **Grading:** insert a new grade revision, its rubric scores, and update the attempt summary in one transaction.
- **Certificate issuance:** compute eligibility from persisted records and insert the unique certificate within one transaction.
- **Outbox:** persist business state and the associated outbox event in the same transaction.

## Migration policy

- Never edit an already-applied SQL migration. Add a new numbered migration.
- `npm run db:migrate` applies sorted SQL migrations with a transaction per file, SHA-256 verification, and a PostgreSQL advisory lock.
- If a historical migration's checksum changes, the runner stops instead of silently accepting drift.
- `npm run db:seed` inserts deterministic synthetic local demo data. The seeded demo accounts intentionally have no password hash and cannot sign in before the authentication milestone provisions credentials.
- Do not seed real learner data, real identity information, or production credentials.
