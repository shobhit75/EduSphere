# EduSphere authentication and authorization

## Current implementation

The Express API provides a database-backed session flow:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | /api/v1/auth/register | Public registration; always grants only the learner role |
| POST | /api/v1/auth/login | Verifies a password and creates a session |
| GET | /api/v1/auth/me | Returns the current authenticated user and roles |
| POST | /api/v1/auth/refresh | Rotates the session token and extends expiry |
| POST | /api/v1/auth/logout | Revokes the current session and clears the cookie |

## Password and session handling

- Passwords are hashed with Node.js scrypt; plaintext passwords are never stored.
- Session tokens are random, opaque values delivered only in an HttpOnly cookie.
- PostgreSQL stores a SHA-256 hash of each session token, never the browser's raw token.
- Sessions expire after seven days. Refresh rotates the token, so the previous cookie becomes invalid.
- Logout marks the session revoked in PostgreSQL.
- Authentication responses use Cache-Control: no-store.
- Cookies use SameSite=Lax; Secure is enabled when NODE_ENV=production.
- Authentication write routes require the configured WEB_ORIGIN and use a per-process IP rate limiter.

## Role and resource rules

- Public registration can create only a learner. Any role field submitted by the browser is ignored.
- Instructor, course-author, assessor, and administrator privileges must be assigned through a trusted operator workflow; there is no public role-grant endpoint.
- requireAnyRole provides role-based route protection.
- canManageCourse checks administrator privilege, instructor/course-author role, ownership, or an explicit course membership.
- canAssessCourse requires administrator privilege or an assessor role plus an explicit assessor membership.
- requireCourseManager and requireCourseAssessor expose these checks as route middleware for subsequent course and grading modules.

## Verification evidence

GitHub Actions run #12 passed the production builds (including the learner sign-in/registration/workspace pages), TypeScript checks, and all 9 authentication/authorization integration tests against a real PostgreSQL service. The suite covers learner-only registration, duplicate email conflicts, trusted-origin enforcement, session lookup, normalized login, generic credential failure, refresh rotation, logout revocation, and course ownership/assessor membership checks.

## Local API test

After PostgreSQL is running and the initial migration has been applied:

    npm run test:api

The integration suite uses the configured DATABASE_URL, inserts synthetic users/courses, and removes those test fixtures after the run. The UI has been compiled in CI; browser interaction and cookie behaviour should still be walked through locally at the configured web/API origins.

## Deliberate limitations before production

- Email ownership verification is not implemented; registrations are active immediately.
- Password reset and account recovery are not implemented.
- The rate limiter is process-local. A multi-instance production deployment must use a shared Redis-backed limiter.
- Privileged role assignment is operator-controlled but does not yet have a dedicated admin UI/API.
- Enrollment authorization, assessment eligibility/attempt-limit authorization, and certificate issuance authorization are not wired yet; these remain part of completing Orion Assessment 04.
- A production release still needs security review, origin/cookie validation against the deployed domain, monitoring, and operational recovery procedures.
