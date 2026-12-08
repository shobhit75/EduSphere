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
| POST | `/courses/:courseId` | Course-manager creates and immediately publishes assessment version 1 for the current published course version |
| GET | `/courses/:courseId` | Course-manager lists published assessments for the current course version |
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
- Assessment versions must match the enrollment's pinned course version. Correct-answer flags are not returned to learners.
- Attempt creation locks the enrollment row in a transaction before counting existing attempts and inserting the next attempt number. A learner cannot exceed the attempt limit with concurrent starts for the same enrollment.
- Quiz answers must reference question and option IDs from that exact assessment version. Single- and multiple-choice answers are graded by exact-set equality; no partial-credit rule exists yet.
- Assignment submissions currently accept written text only. Manual grading requires assessor membership for the course (or administrator role). Each grade saves every rubric criterion and may create a later revision while preserving earlier grade records.
- Scores and pass/fail are computed by the API. The learner sees only their own submission and result.

## Versioning behavior

The database stores an `assessment_versions` record and each attempt stores `assessment_version_id`, so attempts have a stable version reference. This first implementation creates version 1 only and publishes it immediately. An endpoint/UI to create version 2 or later from an existing assessment is not implemented yet; do not edit published questions/rubrics in place. Existing course enrollments continue to use the assessment version attached to their pinned course version.

## Current limits

- The instructor UI currently builds one single-choice quiz question per assessment. The API supports multiple-choice question definitions as well.
- Auto-grading uses exact-set match; partial credit, free-text quiz grading, and advanced question types are not connected.
- `timeLimitMinutes` is stored but a server-side deadline/timeout is not enforced yet.
- Assignment submission accepts text; file upload/storage/virus scanning are not implemented.
- Lesson completion still controls course completion. Passing assessments is not yet required for enrollment completion or certificate eligibility.
- Certificate issuance, notifications, full OpenAPI/Postman documentation, browser E2E, accessibility review, and Windows manual walkthrough remain pending.

## Verification

`apps/api/tests/assessments.test.ts` covers instructor-only authoring, version-1 publication, answer-key privacy, quiz attempt limits, automatic scoring, duplicate submit rejection, written assignment submission, unauthorized assessor denial, assigned assessor queue access, rubric grading, and learner-visible feedback.

GitHub Actions run #24 passed all 19 API integration tests (9 authentication, 5 course, 2 learning, and 3 assessment tests), plus workspace production builds, TypeScript checks, FastAPI tests, migration/seed checks, and PostgreSQL readiness. This is CI evidence, not a claim that the Windows browser walkthrough has been performed.