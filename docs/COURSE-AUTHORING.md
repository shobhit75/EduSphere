# Course authoring and publishing

## Instructor workflow

1. An authenticated user with the global \`instructor\`, \`course_author\`, or \`administrator\` role creates a course.
2. The API creates a private course record and its first draft course version.
3. An authorized course manager adds ordered topics and ordered lessons to that draft.
4. The publish action validates the outline and lesson content.
5. A successful publish marks the version as published and makes the course public.
6. Learners can discover the published course and inspect its public outline.

The instructor UI is at \`/instructor/courses\`. The learner catalog is at \`/catalog\`, with public course outlines at \`/catalog/[slug]\`.

## API routes

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| GET | \`/api/v1/courses/catalog\` | Public | List public courses with a published version |
| GET | \`/api/v1/courses/catalog/:slug\` | Public | Return public metadata, topic names, and lesson summaries |
| GET | \`/api/v1/courses/mine\` | Authenticated course author | List owned or explicitly assigned courses |
| POST | \`/api/v1/courses\` | Instructor, course author, or administrator | Create a private course and its version-1 draft |
| GET | \`/api/v1/courses/:courseId/studio\` | Course manager | Read the course version and its topics/lessons |
| POST | \`/api/v1/courses/:courseId/topics\` | Course manager + trusted origin | Add a topic to the draft |
| POST | \`/api/v1/courses/:courseId/topics/:topicId/lessons\` | Course manager + trusted origin | Add lesson content to a topic in the draft |
| POST | \`/api/v1/courses/:courseId/publish\` | Course manager + trusted origin | Validate and publish the draft |

## Authorization and data rules

- Public registration still creates learner accounts only. No public API grants instructor or administrator roles.
- Course creation requires an instructor, course-author, or administrator role.
- Subsequent course changes require the owner, an explicitly assigned instructor/course-author membership, or an administrator.
- A topic must belong to the course's current draft version. A lesson must belong to a topic in that same draft version.
- Topic and lesson positions are assigned by the API, not accepted from the browser.
- Text lessons require a non-empty body. Video, file, and external lessons require an HTTP or HTTPS content URL.
- Estimated lesson duration, when supplied, must be between 1 and 1,440 minutes.
- Publishing requires at least one topic and at least one lesson, with valid content on every lesson.
- A published version is read-only in this first slice. Creating and editing a later course version is not implemented yet.
- Public catalog and detail endpoints do not expose lesson bodies or content URLs. Actual lesson access must be added behind enrollment authorization.
- Publishing makes the course visibility public. There is no course-visibility editor in this slice.

## Local role setup for demonstration

Public sign-up intentionally cannot create instructors. For a local development demonstration, an operator with direct database access must assign an instructor role to a test account after registration:

    INSERT INTO user_roles (user_id, role)
    SELECT id, 'instructor'
    FROM users
    WHERE lower(email) = lower('YOUR_TEST_EMAIL')
    ON CONFLICT (user_id, role) DO NOTHING;

Replace the example email with the account you registered. This is a local development operation, not a public application route or a production role-management workflow.

## Verification

GitHub Actions run #16 passed the course and authentication API integration suite, Next.js/Express/database production builds, TypeScript checks, FastAPI pytest, and Express/PostgreSQL readiness. This is CI evidence only; the local Windows browser walkthrough has not yet been performed.

The API integration tests exercise:

- Learners cannot create courses even when the request body claims an instructor role.
- New courses are private and start at version 1 in draft state.
- Drafts do not appear in the public catalog.
- Publishing without lessons is rejected.
- Topic and lesson content can be added to a draft.
- Publishing a valid course makes it visible in the catalog and returns its public outline.
- Another instructor without ownership or course membership cannot edit the course.
- Course write requests from an untrusted origin are rejected.
- Public course outline responses omit lesson bodies and content URLs.

Run the suite with:

    npm run test:api

The suite uses the CI PostgreSQL service in GitHub Actions. A local Windows browser walkthrough is still required.

## Deliberate next steps

Enrollment and lesson-access rules, learner lesson rendering, progress updates, new course versions after publication, removal/archive workflow, course image upload, search/filtering, pagination, and browser E2E tests are not implemented in this milestone.
