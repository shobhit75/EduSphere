# EduSphere architecture

## High-level flow

    Learner / Instructor / Author / Assessor / Administrator
                         |
                         v
             Next.js web application
                         |
                 HTTPS / JSON REST
                         |
                         v
               Express business API
                  |          |
                  |          +------ Redis / BullMQ workers
                  |
                  v
               PostgreSQL
                  ^
                  |
       FastAPI processing and analytics
       (bounded compute; no competing system of record)

The browser presents data and collects input. Express owns business transactions and authorization. PostgreSQL is the authoritative store for learning records. FastAPI performs bounded grading utilities and analytics calculations; it does not independently own course, enrollment, attempt, or certificate records.

## Service responsibilities

### Next.js web application
- Role-aware learner, instructor, author, assessor, and administrator experiences.
- Accessible responsive pages and forms.
- Client-side validation for usability, never as the security boundary.
- Calls versioned Express REST APIs; does not connect directly to PostgreSQL or Redis.

### Express business API
- Authentication/session and authorization boundary: scrypt password hashes, opaque HttpOnly session cookies, hashed session tokens in PostgreSQL, expiry, rotation, and revocation.
- Public registration creates learner accounts only; privileged roles require a trusted operator assignment.
- Course manager and assessor checks combine global roles with course ownership or explicit course membership.
- Course hierarchy, ownership, publishing, enrollment, lesson access, progress, attempts, submissions, grading workflow, feedback, certificates, notifications, and audit events.
- Owns database transactions and state transitions.
- Validates all incoming data and enforces request idempotency where operations can be retried.
- Publishes asynchronous work to Redis/BullMQ where appropriate.

### FastAPI processing service
- Deterministic MCQ scoring and rubric aggregation.
- CSV/content metadata validation and certificate-data preparation.
- Learning analytics calculations based on explicitly supplied or authorized data.
- Pydantic schemas, pytest tests, and bounded service timeouts.
- Express remains responsible for persisting authoritative results and enforcing who may request or apply them.

### PostgreSQL
PostgreSQL is the system of record. The TypeScript API accesses it through Drizzle ORM and node-postgres. The typed schema lives in `packages/database/src/schema.ts`; reviewed SQL migrations live in `packages/database/drizzle/migrations/`. The migration runner uses per-file transactions, SHA-256 checksums, and an advisory lock. See [DATA-MODEL.md](DATA-MODEL.md) and [ERD.md](ERD.md).

Initial domain groups include:
- Identity and access: users, roles/permissions, sessions, and audit events.
- Course authoring: courses, course versions, topics, lessons, prerequisites, and content assets.
- Learning: enrollments, progress records, and activity history.
- Assessment: assessment versions, questions, policies, attempts, answers, submissions, rubric criteria, rubric scores, grades, and feedback.
- Credentials and communications: certificate records, notification preferences, notification deliveries, and integration events.

Detailed columns, keys, cardinalities, constraints, and indexes will be designed in the data-model milestone before migrations are treated as stable.

### Redis and workers
- Short-lived cache entries and queues only; not the source of truth.
- BullMQ workers process retry-safe notifications, analytics refreshes, and integration tasks.
- Jobs need stable identifiers/idempotency keys, bounded retries, failed-job visibility, and an operator recovery path.

## Authorization model

Expected application roles are learner, instructor, course author, assessor, and administrator. Permissions must also consider resource relationships:
- An instructor may manage only courses they own or have been explicitly assigned to.
- A learner may access published lessons only when entitled by enrollment and prerequisite rules.
- An assessor may grade only submissions within their assigned scope.
- A learner cannot update grades, attempt counters, progress completion, or certificate status through browser state or direct API manipulation.
- Certificate issuance is a server-side decision based on persisted completion and grading requirements.

Route middleware and resource-check helpers are implemented for role, course-manager, and course-assessor decisions. The full permission matrix and its negative test cases are part of Assessment 04. Email verification and password recovery are not implemented yet.

## API conventions

- Version business endpoints under /api/v1.
- Use a consistent JSON success and error envelope.
- Validate request bodies, path parameters, and query parameters on the server.
- Support pagination and filtering for collection endpoints.
- Include request/correlation IDs in structured logs and error responses.
- Document endpoints and examples in OpenAPI; maintain a Postman collection.
- Use database constraints and transactions for invariants that must hold under concurrent requests.
- Treat published course and assessment versions as immutable; create new versions for edits.

## Local service addresses

| Service | Local address |
| --- | --- |
| Next.js | http://localhost:3000 |
| Express | http://localhost:4000 |
| Express liveness | http://localhost:4000/api/v1/health/live |
| Express readiness | http://localhost:4000/api/v1/health/ready |
| Express health | http://localhost:4000/api/v1/health |
| FastAPI | http://localhost:8000 |
| FastAPI health | http://localhost:8000/healthz |
| PostgreSQL | localhost:5432 |
| Redis | localhost:6379 |

Express readiness now verifies PostgreSQL with a lightweight query. Redis/BullMQ readiness is not implemented yet. FastAPI health currently reports process availability only.

## Trust boundaries and secrets

- Browser input, uploaded files, webhook payloads, and third-party responses are untrusted.
- Keep signing keys, database credentials, payment secrets, and storage credentials in deployment secret management.
- Commit only placeholder values in .env.example.
- Use HTTPS in deployed environments and private networking for the database.
- Use synthetic data and sandbox integrations during development.
