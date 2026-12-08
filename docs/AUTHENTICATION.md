# EduSphere authentication and authorization

## Separate local and organization sign-in

EduSphere keeps its own application session and role model. The existing email/password flow remains the local option; demo accounts are a separate, loopback-only development convenience and are not a production identity system.

A provider-neutral OpenID Connect (OIDC) sign-in path is also implemented. It uses the provider's discovery document, authorization-code flow, PKCE (S256), state and nonce validation, RS256 ID-token signature verification against the provider JWKS, issuer/audience/expiry checks, and a verified email claim. The provider authenticates the person; EduSphere remains responsible for application roles and course permissions.

### Turn on an external provider without changing code

Set these values in the **API service environment**:

| Variable | Purpose |
| --- | --- |
| `OIDC_ISSUER_URL` | Exact issuer base URL from the provider's OIDC configuration |
| `OIDC_CLIENT_ID` | Client/application ID |
| `OIDC_CLIENT_SECRET` | Client secret |
| `API_PUBLIC_URL` | Public base URL of the Express API; used to build the callback URL |
| `WEB_ORIGIN` | Public origin of the EduSphere web app |
| `OIDC_PROVIDER_NAME` | Optional text for the sign-in button |
| `OIDC_TOKEN_AUTH_METHOD` | `client_secret_post` (default) or `client_secret_basic`, matching the provider client configuration |

The default callback URL is:

```text
{API_PUBLIC_URL}/api/v1/auth/oidc/callback
```

Register that exact URL as an allowed redirect/callback URL in the identity provider. You can override it with `OIDC_REDIRECT_URI` when the provider requires a fixed callback URL.

With `AUTH_MODE=hybrid`, the existing local login stays available and the provider button appears automatically once the issuer, client ID, and secret are present. Set `AUTH_MODE=oidc` to disable local password login and public password registration after external sign-in has been configured. If OIDC credentials are missing, the application safely falls back to local sign-in rather than locking out the operator.

This is standard OIDC rather than a vendor-specific SDK. The provider must expose a discovery document and JWKS, allow the authorization-code + PKCE flow, return a verified email, and sign ID tokens with RS256. No provider credentials belong in source control or in `NEXT_PUBLIC_*` variables.

### User and role mapping

- The external identity is uniquely stored by issuer + subject. Provider email alone is not used as the permanent identity key.
- A new external account is created as a learner. A verified external email can link to an existing EduSphere account with the same normalized email.
- An existing instructor, assessor, or administrator keeps the role assignments already stored in EduSphere. The provider cannot grant or elevate roles.
- The callback creates the same server-managed, HttpOnly EduSphere session used by the local login flow.
- Demo accounts are still created only by the local `npm run demo:accounts` provisioner. The provisioner refuses production mode and non-loopback database hosts.

## Local authentication API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/auth/config` | Return enabled sign-in options; never returns provider secrets |
| GET | `/api/v1/auth/oidc/login` | Begin external sign-in |
| GET | `/api/v1/auth/oidc/callback` | Validate provider response and create an EduSphere session |
| POST | `/api/v1/auth/register` | Local public registration; always grants only learner |
| POST | `/api/v1/auth/login` | Local password login |
| GET | `/api/v1/auth/me` | Return the current user and roles |
| POST | `/api/v1/auth/refresh` | Rotate the session token and extend expiry |
| POST | `/api/v1/auth/logout` | Revoke the current session and clear the cookie |

## Password and session handling

- Local passwords are hashed with Node.js scrypt; plaintext passwords are never stored.
- Session tokens are random, opaque values delivered only in an HttpOnly cookie.
- PostgreSQL stores a SHA-256 hash of each session token, never the browser's raw token.
- Sessions expire after seven days. Refresh rotates the token, so the previous cookie becomes invalid.
- Logout marks the session revoked in PostgreSQL.
- Authentication responses use Cache-Control: no-store.
- Cookies use SameSite=Lax; Secure is enabled when NODE_ENV=production.
- Authentication write routes require the configured WEB_ORIGIN and use a per-process IP rate limiter.

## Role and resource rules

- Public password registration and new OIDC registration create only a learner.
- Instructor, course-author, assessor, and administrator privileges must be assigned through a trusted operator workflow; there is no public role-grant endpoint.
- `requireAnyRole` provides role-based route protection.
- `canManageCourse` checks administrator privilege, instructor/course-author role, ownership, or an explicit course membership.
- `canAssessCourse` requires administrator privilege or an assessor role plus an explicit assessor membership.
- `requireCourseManager` and `requireCourseAssessor` expose these checks as route middleware.

## Local demo accounts

Set `EDUSPHERE_DEMO_PASSWORD` in the repository-root `.env` to a unique 12–128 character local-only passphrase, then run:

```bash
npm run demo:accounts
```

The provisioner creates the local instructor, learner, and assessor accounts and assigns the assessor to the demo instructor's active courses. Re-run it after creating another course as the demo instructor. It does not add a public role-grant endpoint and is not a production account-administration workflow.

## Verification and remaining production work

The CI suite validates the local session flow and the authentication configuration endpoint. A real OIDC provider has **not** yet been connected in this repository's hosted environment; finish the provider-console callback registration, set the API environment values, and test a real provider callback before treating external sign-in as production-verified.

Email ownership verification for local registrations, password reset/recovery, shared Redis-backed rate limiting, privileged-role administration, production monitoring, and operational recovery still require implementation and review. Manual browser review and production security review remain separate release gates.
