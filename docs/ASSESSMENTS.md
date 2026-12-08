# Quizzes, assignments, attempts, and assessor grading

This milestone adds version-1 assessment records to published course versions and connects instructor authoring, learner attempts, and assessor grading. PostgreSQL is authoritative for permissions, attempt counts, answers, scores, submissions, and feedback.

## Learner and instructor journey

1. An instructor/course author/admin opens `/instructor/courses/[courseId]/assessments` for a published course and creates a quiz or assignment. The API creates assessment version 1 and publishes it in the same transaction.
2. A learner opens an enrolled course room. Published assessments attached to the learner's pinned course version appear in the course room.
3. The learner starts an attempt. The server verifies ownership of the enrollment, course-version match, published assessment version, and attempt limit.
4. A quiz submission is graded by exact option-set match on the server. An assignment submission stores written text and waits in the assigned assessor's queue.
5. An assessor assigned through `course_members.role = assessor` (or an administrator) reviews the text, awards each rubric criterion, and saves feedback. Grade revisions are stored as separate grade records.
6. The learner can see quiz scores or assignment feedback through the attempt result page.

## API

All routes are mounted at `/api/v1/assessments`. Session cookies are required. Writes require the configured `WEB_ORIGIN`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/courses/:courseId` | Course manager creates and immediately publishes assessment version 1 for the current published course version |
| POST | `/courses/:courseId/:assessmentId/versions` | Course manager creates the next published copy-forward version, optionally overriding attempt limit, pass mark, deadline, and required-for-completion flag |
| GET | `/courses/:courseId` | Course manager lists only the latest published version of each assessment for the current course version |
| GET | `/assessor/courses` | Lists published courses assigned to the assessor (administrators see all published courses) |
| GET | `/enrollments/:enrollmentId` | Lists published assessments for the learner's own enrollment and attempt status |
| POST | `/enrollments/:enrollmentId/:assessmentVersionId/attempts` | Starts a learner-owned attempt if the attempt limit permits it |
| GET | `/attempts/:attemptId` | Returns the caller's attempt, learner-safe quiz options or assignment rubric |
| POST | `/attempts/:attemptId/submit` | Submits answers or written assignment text; quizzes are automatically graded |
| GET | `/attempts/:attemptId/result` | Returns the learner's own result and, for assignments, grade/feedback/rubric scores |
| GET | `/courses/:courseId/submissions` | Lists submitted/graded assignments for an authorized course assessor |
| GET | `/courses/:courseId/submissions/:attemptId` | Returns one assigned submission and its rubric to the authorized assessor |
| POST | `/courses/:courseId/attempts/:attemptId/grade` | Saves rubric scores, criterion comments, overall feedback, and a new grade revision |

## Authorization and integrity

- Assessment authoring requires a course manager: course owner, explicit instructor/course-author course member, or administrator.
- Learner routes require the learner role and verify that the enrollment belongs to the signed-in user.
- Assessment versions must match the enrollment's pinned course version. Learner listing endpoints show the latest published assessment version only. Correct-answer flags are not returned to learners.
- Copy-forward versions preserve the prior version's questions/options or rubric. The new version is published immediately; editing copied question/rubric content is not available in this UI yet.
- Attempt creation locks the enrollment row in a transaction before counting existing attempts and inserting the next attempt number. A learner cannot exceed the attempt limit with concurrent starts for the same enrollment.
- `timeLimitMinutes` is enforced from the persisted `started_at` timestamp. Attempt retrieval and submission close expired in-progress attempts as `voided`; voided attempts consume an attempt slot.
- Quiz answers must reference question and option IDs from that exact assessment version. Single- and multiple-choice answers are graded by exact-set equality; no partial-credit rule exists yet.
- Assignment submissions currently accept written text only. Manual grading requires assessor membership for the course (or administrator role). Each grade saves every rubric criterion and may create a later revision while preserving earlier grade records.
- Scores and pass/fail are computed by the API. The learner sees only their own submission and result.
- A version marked `requiredForCompletion` participates in course completion only while it is the latest published version of that assessment. A required assessment needs at least one `graded` attempt with `passed = true` for that enrollment.

## Versioning behavior

The database stores an `assessment_versions` record and each attempt stores `assessment_version_id`, so attempts have a stable version reference. Version 1 is created with the assessment and published immediately. Course managers can create version 2 or later using the copy-forward endpoint; it clones question/options or rubric records and publishes the new snapshot. Optional policy overrides include attempt limit, pass mark, time limit, and required-for-completion. Existing attempts stay on the version they started. The web page does not yet support editing the copied question/rubric content after cloning.

## Current limits

- The instructor UI currently builds one single-choice quiz question per assessment. The API supports multiple-choice question definitions as well.
- Auto-grading uses exact-set match; partial credit, free-text quiz grading, and advanced question types are not connected.
- The attempt deadline is derived from `started_at + time_limit_minutes`; no separate deadline column is needed. Expired attempts are voided and consume an attempt.
- Assignment submission accepts text; file upload/storage/virus scanning are not implemented.
- Course completion requires all lessons plus a passing graded attempt for each latest published assessment version marked `required_for_completion`.
- Certificate eligibility is checked server-side. Issuance is idempotent per enrollment, stores a learner/course snapshot, and can be publicly verified by certificate number. If a later grade revision causes a required assessment to fail, enrollment completion is reopened and the issued certificate is revoked.
- Certificates are not digitally signed or rendered as PDFs. A revoked certificate cannot currently be reissued. Notifications, full OpenAPI/Postman documentation, browser E2E, accessibility review, and Windows manual walkthrough remain pending.

## Verification

`apps/api/tests/assessments.test.ts` covers instructor-only authoring, version-1 publication, answer-key privacy, attempt limits, automatic scoring, duplicate submission rejection, assignment submission and assessor grading, version copy-forward, server-side timeout/voiding, required-assessment completion, certificate issuance/idempotency/verification, and certificate revocation after a failing regrade.

The assessment lifecycle changes add migration `0002_assessment_completion.sql` and four further lifecycle tests. CI verification for this expanded milestone is pending; the last green baseline was run #26 with 19 API tests. This is CI evidence only and does not claim that the Windows browser walkthrough has been performed.

## Lifecycle verification

GitHub Actions run #28 passed 22 API integration tests (9 auth, 5 course, 2 learning, 6 assessment), workspace production builds, TypeScript, migration/seed repeatability, FastAPI, and PostgreSQL readiness.
