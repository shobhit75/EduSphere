# EduSphere

EduSphere is a learning-management platform for learners, instructors, course authors, assessors, and administrators. It is being developed both as a usable product and as the implementation of Orion LMS Project 05.

## The product journey

1. An instructor creates and publishes a course with topics, lessons, and an assessment.
2. A learner discovers the course and enrolls.
3. The learner studies lessons; the server records progress and enforces prerequisites.
4. The learner submits an assessment or assignment.
5. An authorized assessor grades the work and provides feedback.
6. The platform determines certificate eligibility from persisted, server-verified results.

The browser is never the authority for enrollment, progress, grades, attempt limits, or certificates.

## Current checkpoint

**Foundation, database schema, local and configurable OpenID Connect sign-in, course editing/version cloning, direct-to-object-storage video/PDF uploads, learner enrollment/progress, assessment versioning, server-enforced attempt deadlines, required-assessment completion, assessor grading, certificate eligibility/issuance, and provisioned demo-role sign-in are implemented. CI verification for the latest authoring/auth/media changes is in progress; do not treat external provider login or object storage as live until credentials, callback registration, bucket CORS, and live integration tests are completed. The run passed all 24 API integration tests and a real Chromium end-to-end journey covering course creation, enrollment, lesson progress, quiz and assignment submission, assessor grading, certificate issuance, and public verification. Manual Windows browser validation and production deployment remain separate tasks.**

- [Delivery roadmap and all 15 assessment mappings](docs/PROJECT-ROADMAP.md)
- [Architecture and data ownership](docs/ARCHITECTURE.md)
- [PostgreSQL data model](docs/DATA-MODEL.md)
- [Entity relationship diagram](docs/ERD.md)
- [Authentication and authorization](docs/AUTHENTICATION.md)
- [Course authoring and publishing](docs/COURSE-AUTHORING.md)
- [Learner enrollment, lesson access, and progress](docs/LEARNER-ENROLLMENT.md)
- [Quizzes, assignments, attempts, and assessor grading](docs/ASSESSMENTS.md)
- [Assessment lifecycle, completion rules, and certificates](docs/ASSESSMENT-LIFECYCLE.md)
- [Multi-role browser walkthrough and acceptance checklist](docs/BROWSER-WALKTHROUGH.md)

## Technology baseline

| Area | Technology |
| --- | --- |
| Web application | Next.js App Router, React, TypeScript, Tailwind CSS |
| Primary business API | Node.js, Express, TypeScript, REST |
| Processing and analytics | Python, FastAPI, Pydantic, pytest |
| System of record | PostgreSQL |
| Cache and asynchronous jobs | Redis, BullMQ |
| Frontend state and forms | TanStack Query; schema-based validation |
| Automated testing | Vitest/Jest, React Testing Library, Supertest, pytest, HTTPX, Playwright |
| Delivery | Docker, Docker Compose, GitHub Actions |
| API contract | OpenAPI/Swagger and Postman |
| Hosting | Cloud VM or managed hosting, HTTPS, reverse proxy, backups and monitoring |

The root `package-lock.json` pins the validated workspace dependency graph. The web scaffold starts on the maintained Next.js 16 line. See the [official Next.js support policy](https://nextjs.org/support-policy).

## Local development

Prerequisites: Node.js 24 or a compatible supported Node.js release, npm, Python 3.12+, and Docker Desktop with Docker Compose.

1. Copy `.env.example` to `.env`; change the local database password and set `EDUSPHERE_DEMO_PASSWORD` to a unique local-only passphrase (12–128 characters).
2. Start PostgreSQL and Redis with `docker compose up -d`.
3. Run `npm ci` from the repository root (the committed lockfile pins the dependency graph).
4. Apply the database schema with `npm run db:migrate`.
5. Insert synthetic demo data with `npm run db:seed`.
6. Provision sign-in credentials and local instructor/learner/assessor roles with `npm run demo:accounts`. This command refuses production mode and non-local database hosts. Re-run it after the demo instructor creates a course so the demo assessor is assigned to that course.
7. Run the API integration suite with `npm run test:api`.
8. Run `npm run dev` to start the web app and Express API. The database package is built automatically first.
9. In another terminal, create a Python virtual environment in `services/analytics`, install `requirements.txt`, then run `uvicorn app.main:app --reload --port 8000`.

The three local sign-in emails are `instructor@edusphere.local`, `learner@edusphere.local`, and `assessor@edusphere.local`; all use the value you set in `EDUSPHERE_DEMO_PASSWORD`. Keep these accounts and credentials local only. See the browser walkthrough for the end-to-end acceptance steps.

Local URLs:
- Web: http://localhost:3000
- Express API liveness: http://localhost:4000/api/v1/health/live
- Express API readiness (includes PostgreSQL): http://localhost:4000/api/v1/health/ready
- Express API health: http://localhost:4000/api/v1/health
- Auth API: http://localhost:4000/api/v1/auth
- Sign in: http://localhost:3000/login
- Registration: http://localhost:3000/register
- Learner workspace: http://localhost:3000/workspace
- My learning dashboard: http://localhost:3000/workspace/learning
- Enrolled course room: http://localhost:3000/learn/ENROLLMENT_ID
- Instructor course studio: http://localhost:3000/instructor/courses (requires instructor/course-author/admin role)
- Course assessment authoring: http://localhost:3000/instructor/courses/COURSE_ID/assessments
- Learner assessment attempt: http://localhost:3000/assessments/attempt/ATTEMPT_ID
- Assessor workspace: http://localhost:3000/assessor (requires course assessor membership or administrator role)
- Certificate verification: http://localhost:3000/certificates/verify/CERTIFICATE_NUMBER
- Certificate API: http://localhost:4000/api/v1/certificates
- Published course catalog: http://localhost:3000/catalog
- FastAPI health: http://localhost:8000/healthz
- PostgreSQL: localhost:5432
- Redis: localhost:6379

Express readiness checks PostgreSQL connectivity. The FastAPI health endpoint reports process availability. Neither endpoint proves LMS business functionality.

## Product and engineering principles

- **Server-authoritative rules:** permissions, enrollment, course access, prerequisite evaluation, attempt policies, grades, and certificates are checked by the API.
- **Traceable learning records:** preserve assessment versions, attempts, submissions, rubric scores, grade changes, and certificate issuance history.
- **Safe retries:** duplicate submissions, webhook deliveries, and background jobs must not create duplicate business effects.
- **Accessible by default:** responsive layouts, semantic controls, keyboard support, and clear loading, empty, and error states.
- **Honest integration status:** sandbox, mock, and production integrations are labelled accurately.
- **Evidence before completion:** tests, documentation, a repeatable demonstration, and CI results are required for each milestone.

## Security and responsible use

Use synthetic learner data and sandbox integrations during development. Never commit credentials, real identity documents, or sensitive learner records. A successful local demo is not a claim of production security or regulatory compliance.
