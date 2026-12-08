# Learner enrollment, lesson access, and progress

This milestone connects the published catalog to a learner-owned course room. PostgreSQL is the system of record; the browser never determines enrollment eligibility or completion.

## Learner journey

1. Sign in with an account that has the learner role.
2. Open a public published course from /catalog and choose Enroll and start learning.
3. The API pins the enrollment to the newest published course version and creates one not_started progress row for each lesson in that version.
4. Open the course room at /learn/{enrollmentId}. The outline shows progress and the lesson endpoint returns protected content.
5. Save a lesson as in_progress or completed. The server persists the state and marks the enrollment completed only when every lesson in the pinned version is completed.

## API

All routes are mounted at /api/v1/learning and use the existing HttpOnly session cookie. Learner endpoints require an authenticated learner role. Responses set Cache-Control: no-store.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /enrollments | List the signed-in learner's active/completed enrollments and progress totals |
| POST | /courses/:courseId/enroll | Enroll in a public course's latest published version; idempotent for that user/version |
| GET | /enrollments/:enrollmentId/lessons | Return the pinned version outline and lesson progress, without lesson bodies or content URLs |
| GET | /enrollments/:enrollmentId/lessons/:lessonId | Return content only when the enrollment belongs to the caller and the lesson belongs to that course version |
| PATCH | /enrollments/:enrollmentId/lessons/:lessonId/progress | Persist in_progress/completed and a non-decreasing playback position in seconds |

POST and PATCH require the configured WEB_ORIGIN. Cross-user enrollment lookups return 404. Lesson IDs from another course version cannot be read or updated through an enrollment.

## Version and progress rules

- Each enrollment stores course_id and course_version_id. A later published version does not silently move existing learners to new content.
- The unique user/version constraint provides idempotent enrollment. A repeated request returns the existing enrollment.
- Progress rows are pre-created for every lesson. Completed status is monotonic; later in_progress writes cannot reopen a completed lesson. Position seconds cannot decrease.
- The server calculates percentage from lesson progress. Course completion is persisted only when at least one lesson exists and all lesson rows are complete.
- When lesson_prerequisites contains relationships for a course version, both lesson opening and progress writes reject unmet prerequisites with LESSON_LOCKED.
- Public catalog/detail responses remain outline-only; the learner API is the only implemented route that returns lesson body or contentUrl.

## Verification

apps/api/tests/learning.test.ts creates synthetic users, a published two-lesson course, and a prerequisite. It covers enrollment idempotency, cross-user privacy, outline/content separation, prerequisite blocking, saved position, monotonic completion, overall course completion, untrusted origins, and anonymous access.

GitHub Actions run #19 passed the full workflow after correcting the typed-schema mapping from physical created_at to the migration's enrolled_at column. All 16 API integration tests passed across authentication, course authoring, and learner learning suites. Production builds, TypeScript, migrations, repeatable seed, FastAPI tests, and Express/PostgreSQL readiness also passed. No local Windows browser walkthrough is claimed.

## Known limits

- There is no prerequisite editor in the instructor studio yet; prerequisites can currently be configured through the data model.
- Quiz/assignment completion is not part of course completion eligibility yet.
- Video/file/external content URLs are returned to the enrolled learner and opened directly. EduSphere does not proxy, stream, or enforce the media provider's own access controls.
- Position is persisted in seconds, but this UI does not yet include a media player or periodic playback heartbeat.
- Cancel/reactivation behavior exists only at the API/data layer; there is no learner cancellation control.
- Browser E2E, accessibility review, and Windows local verification remain pending.