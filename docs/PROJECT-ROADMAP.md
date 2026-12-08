# EduSphere project cycle and delivery roadmap

This roadmap is the working source of truth for what we are building, in what order, and what evidence will prove completion. It preserves Orion LMS assessment numbers while arranging implementation dependencies in a product-first order.

## Completion vocabulary

- **Not started:** no implementation evidence yet.
- **In progress:** implementation is underway; not accepted as complete.
- **Implemented:** code exists, but required verification or evidence may still be missing.
- **Verified:** acceptance checks and tests pass, documentation exists, and the feature can be demonstrated.
- **Production-ready:** verified plus security, operations, backup/restore, and deployment controls have been reviewed.

## The full project cycle

| Stage | What we do | Exit condition |
| --- | --- | --- |
| 0. Product definition | Define users, workflows, scope, constraints, and architecture | User journeys and architecture boundaries are documented |
| 1. Engineering foundation | Create web, API, Python service, local infrastructure, environment rules, and CI baseline | CI build/typecheck/FastAPI/PostgreSQL readiness checks pass; Windows local run pending |
| 2. Domain data model | Design PostgreSQL entities, relations, constraints, indexes, migrations, and seed data | Schema, migration, ERD, and repeatable seed validated in CI; Windows local run pending |
| 3. Identity and authorization | Add sign-in/session lifecycle, role permissions, course ownership, enrollment checks, and resource access | Registration/login/session rotation/revocation and course-scope authorization tests pass in CI; local Windows run pending |
| 4. Course authoring and learner UI | Build catalog, instructor authoring, learner dashboard, lesson room, assessment and assignment screens, assessor review and admin reporting | A Chromium browser journey passed CI run #49 across course creation/publication, catalog enrollment, lesson progress, quiz/assignment submission, assessor grading and certificate verification; manual Windows validation and remaining portals remain |
| 5. Core learning APIs | Implement course/topic/lesson, enrollment, progress, attempt, submission, grading, feedback, and certificate REST modules | Course authoring, learner enrollment/progress, assessment authoring/versioning, attempts, auto-grading, written submissions, assessor grading, certificate issuance and revocation are verified in CI run #49; the Chromium browser journey also exercises the complete persisted workflow
| 6. Progress and assessment rules | Add prerequisites, sequential unlocks, deadlines, attempt policies, grading states, re-evaluation, and eligibility | Lesson prerequisites, persisted progress, server-enforced attempt deadlines/limits, required-assessment completion, grading revisions, certificate eligibility, issuance and revocation are covered by API integration tests and the Chromium learner-to-certificate journey in CI run #49 |
| 7. Grading and content utilities | Add deterministic MCQ grading, rubric aggregation, CSV import validation, metadata processing, and certificate preparation | Python tests, sample inputs/outputs, and benchmark evidence exist |
| 8. Learning analytics | Add completion, progress, cohort performance, and transparent at-risk indicators | Analytics definitions are documented and tested against synthetic data |
| 9. External integrations | Add video, object storage, email/calendar, and payment sandbox adapters | Timeouts, retries, webhook verification, idempotency, and failures are tested |
| 10. Containerization | Containerize web, API, Python services, database, Redis, and workers | A clean clone can start the stack reproducibly with Compose |
| 11. Content governance | Add reviewed branches, assessment/course versioning, change history, protected branches, and migration review | Course content changes are traceable and version-safe |
| 12. Workflow assurance | Add unit, API, integration, E2E, security, concurrency, and failure-path tests | Critical learner workflows pass in CI |
| 13. API documentation | Publish OpenAPI/Swagger and Postman examples | Documented calls match real endpoints |
| 14. Deployment and operations | Deploy portals and services with HTTPS, private database networking, storage/video, backups, monitoring, and release controls | Production-like deployment, restore evidence, and runbook exist |
| 15. Incident simulation | Resolve incorrect grades, duplicate attempts, progress drift, video access failure, and incorrect certificates | Each incident has RCA, fix, regression test, and prevention notes |

## Orion handbook assessment crosswalk

All 15 assessments are mandatory. These statuses are conservative. Code in GitHub is not marked verified until a clean local run and required tests pass.

| Assessment | Scope | Status |
| --- | --- | --- |
| 01 | Learner and author frontend | In progress — instructor studio, published catalog/detail, enrollment, learner dashboard/room, visual assessment builder, timed attempts, completion panel, certificate verification, and role-aware homepage journey pass the Chromium E2E path in CI run #49; manual Windows validation and remaining portals remain |
| 02 | LMS backend APIs | CI verified for course authoring/catalog, enrollment/protected lesson content/progress, assessment version copy-forward, quiz/assignment attempts, deadline enforcement, required-assessment completion, certificate eligibility/issuance and revocation in GitHub Actions run #49 |
| 03 | Learning data model | CI verified (schema, migration, idempotent seed, local-role provisioner, builds and typechecks); Windows local verification pending |
| 04 | Learning authorization | In progress — authentication/session, course ownership, learner-owned enrollment/attempts, course-assessor grading, and owner-scoped certificate eligibility/issuance pass CI run #49; browser testing verifies the instructor, learner and assigned assessor journey; production privileged-account administration remains |
| 05 | Python grading and content utilities | Not started |
| 06 | FastAPI learning analytics | Not started |
| 07 | Progress and assessment engine | CI verified for lesson prerequisites/progress, latest-required-assessment pass checks, server attempt deadlines, enrollment completion synchronization and certificate revocation rules in GitHub Actions run #49 |
| 08 | EdTech integrations | Not started |
| 09 | Docker LMS environment | In progress |
| 10 | Git and course-content governance | Not started |
| 11 | LMS CI/CD | In progress — foundational CI verification workflow added; full security/image/staging/release pipeline remains |
| 12 | Learning workflow testing | In progress — CI run #49 passed 24 API integration tests plus one Chromium E2E scenario that creates and publishes a course, enrolls a learner, completes a lesson, submits a quiz and assignment, grades the assignment, and issues/verifies a certificate; manual Windows validation, browser security, and broader concurrency/failure-path suites remain |
| 13 | LMS API documentation | Not started |
| 14 | LMS deployment | Not started |
| 15 | LMS incident simulation | Not started |

The early delivery stages deliberately combine work from several handbook assessments. A safe learner journey needs the data model and authorization before its UI can be considered genuinely functional.

## Recommended usable-product releases

### Release 1 — Local foundation
- Web, Express API, and FastAPI start independently.
- PostgreSQL and Redis start locally.
- Health checks and environment examples are present.

### Release 2 — First usable LMS journey
- Instructor can sign in and create a course with topics and lessons.
- Learner can sign in, browse, enroll, and open permitted lessons.
- Progress persists on the server.
- Learner can take a versioned quiz or submit an assignment.
- Assessor can grade and return feedback.
- Certificate eligibility is calculated by the server.
- Tests prove access control, attempt limits, duplicate handling, and certificate rules.

### Release 3 — Operational LMS
- Analytics, notifications, video/file storage, and sandbox integrations work.
- Docker, CI/CD, monitoring, backups, restore drills, API documentation, and incident procedures are complete.

A release is not called usable merely because its front end looks complete. It must complete the relevant workflow using persisted data and server-enforced rules.

## Milestone evidence template

For every milestone, record:
1. What changed and why.
2. Files/modules and database migrations added.
3. Commands executed and environment used.
4. Tests run, exact result, and unresolved failures.
5. Screenshots or recording, API examples, logs, or deployment URL.
6. Known limitations and whether any integration is mocked or sandbox-only.
7. Commit and pull-request links.

## Current engineering checkpoint

- Automated workflow: `.github/workflows/foundation.yml` runs on pushes and pull requests to `main`.
- CI starts PostgreSQL 17 and Redis 7, syncs the npm lockfile, installs with `npm ci`, applies migrations twice, seeds twice, checks fixture counts, provisions synthetic instructor/learner/assessor accounts, builds/typechecks workspaces, runs the Express authentication/authorization integration suite (including demo role login and workspace reads), tests FastAPI, installs Chromium, and runs the full browser workflow against local web/API processes and PostgreSQL.
- On a push to `main`, CI commits any lockfile changes; pull-request runs never write to the repository.
- **Verified in GitHub Actions run #49:** dependency installation, Compose validation, migrations and rerun, seed and rerun, fixture integrity, local demo-role provisioning, all workspace production builds, TypeScript checks, 24 Express integration tests, FastAPI pytest, Chromium installation, and the complete multi-role browser journey. Windows local execution and manual visual review remain unverified.

## Current course-delivery checkpoint

- Course API: `apps/api/src/courses/router.ts`, mounted at `/api/v1/courses`.
- Instructor UI: `/instructor/courses`; learner catalog: `/catalog`; published course outline: `/catalog/[slug]`.
- Courses begin as private with version 1 in draft state. Instructors/course authors/admins can create courses; course edits require ownership or explicit course manager membership.
- Topics and lessons are ordered within their draft version. Publishing requires at least one topic, at least one lesson, and valid lesson content; successful publish marks the version published and course public.
- Public catalog/detail responses expose metadata and outline summaries, not lesson bodies or content URLs.
- **Verified in GitHub Actions run #49:** assessment version copy-forward with editable questions/options/rubrics, attempt deadline enforcement/voiding, required-assessment completion, certificate eligibility and idempotent issuance, public verification, certificate revocation after a failing regrade, and the Chromium browser journey from course setup through certificate verification. Manual Windows browser review, file uploads, PDF/signature certificates and notification delivery remain pending.

## Current delivery checkpoint

- Drizzle typed schema: `packages/database/src/schema.ts`.
- Initial PostgreSQL migration: `packages/database/drizzle/migrations/0001_initial_schema.sql`.
- Migration runner: `npm run db:migrate` (transaction per file, checksum verification, advisory lock).
- Synthetic starter fixtures: `npm run db:seed`.
- Data dictionary and integrity decisions: [DATA-MODEL.md](DATA-MODEL.md).
- Relationship diagram: [ERD.md](ERD.md).
- Authentication routes: POST /register, POST /login, GET /me, POST /refresh, and POST /logout.
- Web pages: `/login`, `/register`, and `/workspace` use the HttpOnly session cookie. A local-only role provisioner sets a password hash for demo instructor, learner, and assessor accounts; CI signs into each account and confirms it can load its role-scoped data. Login redirects preserve the selected workflow path, and the Chromium E2E journey passes in CI run #49. Manual Windows browser review remains pending.
- Password hashing: Node scrypt; session cookie: HttpOnly, SHA-256 token hash stored in PostgreSQL, seven-day expiry, rotation, and revocation.
- Public registration grants only the learner role. Resource helpers enforce course ownership/membership, learner enrollment ownership, learner-owned assessment attempts and assessor assignment. Assessment attempt limits, manual grading access, owner-scoped certificate eligibility/issuance, and provisioned demo-role workspace access are CI verified in run #49.
- Integration tests cover registration/role escalation, session lifecycle, trusted origin, course ownership, enrollment privacy, lesson prerequisites/progress, attempt limits, answer-key privacy, automatic quiz grading, assignment submission, assessor membership, rubric grading and learner-visible feedback.
- **Verified in GitHub Actions run #49:** API/UI production builds, TypeScript checks, 24 API integration tests, provisioned demo-role login/workspace checks, FastAPI tests, and the multi-role Chromium journey. **Still required for full Assessment 04:** production account-administration controls, email verification, and password recovery. Also pending: Windows local run and manual browser review.

## Assessment workflow checkpoint

- Assessment API: `apps/api/src/assessments/router.ts`, mounted at `/api/v1/assessments`.
- Instructor page: `/instructor/courses/[courseId]/assessments`; learner course room lists assessments and links to `/assessments/attempt/[attemptId]`; assessor dashboard: `/assessor`, with course queue at `/assessor/courses/[courseId]`.
- Assessment creation attaches a version-1 record to the current published course version and publishes atomically. Course managers can create an unpublished copy-forward draft, edit quiz questions/options or assignment rubric criteria and policy settings in the visual builder, then publish a new immutable version. Attempts retain the exact `assessmentVersionId` they started with. New attempts must use the latest published version, while existing attempts on older versions can be resumed and submitted.
- Quiz support: single-choice and multiple-choice question data at the API; exact-set auto-grading (no partial credit). The current instructor screen creates a single-choice quiz.
- Assignment support: written-text submission, rubric criteria, assessor queue, course-membership authorization, grade revisions, criterion comments and learner-visible feedback. No attachment upload or storage adapter exists.
- Attempt start locks the learner enrollment row while checking the attempt count, so concurrent starts for that enrollment cannot bypass the configured limit. Correct-answer flags are never returned to the learner attempt endpoint.
- Attempt deadlines are calculated from `started_at + time_limit_minutes`. Both attempt retrieval and submission enforce expiry on the server; an expired attempt becomes `voided` and consumes an attempt.
- Course completion requires every lesson and every latest published assessment version flagged `required_for_completion` to have a passing graded attempt. A later failing grade revision reopens completion and revokes an issued certificate.
- Learners can view eligibility, issue one certificate per enrollment, and use the public verification route. The issued row freezes learner/course identity data in its snapshot.
- Current limits: certificate numbers are database-backed but not digitally signed and no PDF is generated; revoked certificates cannot yet be reissued; assignment file uploads, OpenAPI/Postman, browser security/concurrency E2E and Windows manual review remain pending.
- **Verified in GitHub Actions run #49:** 24/24 API integration tests across four suites, including demo role login and role-scoped workspace reads, plus workspace builds, TypeScript, migration/seed checks, FastAPI and one passing Chromium E2E journey covering the six major workflow stages. Manual Windows browser review remains pending.

## Our recurring conversation checkpoint

At the beginning and end of every continuation, report:

**Here we are**
- Current stage and handbook assessments in scope.
- What is verified complete.
- What is implemented but not yet verified.
- Current blocker or risk.
- The next concrete task and its acceptance test.

Never silently skip a failed test, mark a mock as real, or ask the learner to repeat information already present in this roadmap.
