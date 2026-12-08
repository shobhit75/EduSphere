import { Router, type Request, type RequestHandler } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import { authSessions, auditLogs, userRoles, users } from '@edusphere/database/schema';
import { hashPassword, isPasswordLengthValid, verifyPassword } from './password.js';
import {
  clearSessionCookie,
  createSessionToken,
  hashSessionToken,
  readSessionToken,
  SESSION_DURATION_MS,
  setSessionCookie,
} from './session.js';
import { requireAuthenticatedUser } from './authorization.js';
import { isLocalPasswordEnabled } from './oidc-router.js';

const router = Router();
const configuredOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;

router.use((_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function parseDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const displayName = value.trim();
  if (displayName.length < 2 || displayName.length > 120) return null;
  return displayName;
}

function requestMetadata(request: Request): { userAgent: string | null; ipAddress: string | null } {
  return {
    userAgent: request.get('user-agent')?.slice(0, 1000) ?? null,
    ipAddress: request.ip?.slice(0, 64) ?? null,
  };
}

function isUniqueViolation(error: unknown): boolean {
  let currentError: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (!isRecord(currentError)) return false;
    if (currentError.code === '23505') return true;
    currentError = currentError.cause;
  }

  return false;
}

const requireTrustedOrigin: RequestHandler = (request, response, next) => {
  const origin = request.get('origin');
  if (!origin || origin !== configuredOrigin) {
    response.status(403).json({
      error: {
        code: 'UNTRUSTED_ORIGIN',
        message: 'This request did not originate from the configured EduSphere web application.',
      },
    });
    return;
  }
  next();
};

function createIpRateLimiter(limit: number, windowMs: number): RequestHandler {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (request, response, next) => {
    const now = Date.now();
    const key = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    if (buckets.size > 10_000) {
      for (const [entryKey, entry] of buckets) {
        if (entry.resetAt <= now) buckets.delete(entryKey);
      }
    }

    if (bucket.count > limit) {
      response.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      response.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many authentication requests. Try again later.',
        },
      });
      return;
    }

    next();
  };
}

const registrationLimit = createIpRateLimiter(5, 15 * 60 * 1000);
const loginLimit = createIpRateLimiter(10, 15 * 60 * 1000);
const refreshLimit = createIpRateLimiter(30, 60 * 1000);

router.post('/register', requireTrustedOrigin, registrationLimit, async (request, response, next) => {
  if (!isLocalPasswordEnabled()) {
    response.status(403).json({ error: { code: 'PASSWORD_AUTH_DISABLED', message: 'Use the configured organization sign-in to access EduSphere.' } });
    return;
  }
  try {
    if (!isRecord(request.body)) {
      response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'A JSON request body is required.' } });
      return;
    }

    const email = normalizeEmail(request.body.email);
    const displayName = parseDisplayName(request.body.displayName);
    const password = request.body.password;

    if (!email || !displayName || typeof password !== 'string' || !isPasswordLengthValid(password)) {
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Provide a valid email, a name between 2 and 120 characters, and a password between 12 and 128 characters.',
        },
      });
      return;
    }

    const passwordHash = await hashPassword(password);
    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const metadata = requestMetadata(request);

    const created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email, displayName, passwordHash, status: 'active' })
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
        });

      await tx.insert(userRoles).values({ userId: user.id, role: 'learner' });

      await tx.insert(authSessions).values({
        userId: user.id,
        tokenHash,
        userAgent: metadata.userAgent,
        ipAddress: metadata.ipAddress,
        expiresAt,
      });

      await tx.insert(auditLogs).values({
        actorId: user.id,
        action: 'auth.registered',
        entityType: 'user',
        entityId: user.id,
        context: { assignedRole: 'learner' },
      });

      return user;
    });

    setSessionCookie(response, token, expiresAt);
    response.status(201).json({
      data: {
        user: { ...created, roles: ['learner'] },
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      response.status(409).json({
        error: {
          code: 'EMAIL_ALREADY_REGISTERED',
          message: 'An account with this email address already exists.',
        },
      });
      return;
    }
    next(error);
  }
});

router.post('/login', requireTrustedOrigin, loginLimit, async (request, response, next) => {
  if (!isLocalPasswordEnabled()) {
    response.status(403).json({ error: { code: 'PASSWORD_AUTH_DISABLED', message: 'Use the configured organization sign-in to access EduSphere.' } });
    return;
  }
  try {
    const body = isRecord(request.body) ? request.body : {};
    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || password.length === 0 || password.length > 128) {
      response.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'A valid email and password are required.' },
      });
      return;
    }

    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        passwordHash: users.passwordHash,
        status: users.status,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const passwordMatches = user?.passwordHash
      ? await verifyPassword(password, user.passwordHash)
      : false;

    if (!user || !passwordMatches) {
      response.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' },
      });
      return;
    }

    if (user.status !== 'active') {
      response.status(403).json({
        error: { code: 'ACCOUNT_UNAVAILABLE', message: 'This account is not currently available.' },
      });
      return;
    }

    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const metadata = requestMetadata(request);

    const roles = await db.transaction(async (tx) => {
      await tx.insert(authSessions).values({
        userId: user.id,
        tokenHash,
        userAgent: metadata.userAgent,
        ipAddress: metadata.ipAddress,
        expiresAt,
      });

      await tx.insert(auditLogs).values({
        actorId: user.id,
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
        context: {},
      });

      const roleRows = await tx
        .select({ role: userRoles.role })
        .from(userRoles)
        .where(eq(userRoles.userId, user.id));

      return roleRows.map((row) => row.role);
    });

    setSessionCookie(response, token, expiresAt);
    response.status(200).json({
      data: {
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          roles,
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/refresh', requireTrustedOrigin, refreshLimit, requireAuthenticatedUser, async (request, response, next) => {
  try {
    const oldToken = readSessionToken(request.headers.cookie);
    if (!oldToken || !request.auth) {
      clearSessionCookie(response);
      response.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Your session is invalid or has expired.' } });
      return;
    }

    const newToken = createSessionToken();
    const oldTokenHash = hashSessionToken(oldToken);
    const newTokenHash = hashSessionToken(newToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS);
    const metadata = requestMetadata(request);

    const rotated = await db.transaction(async (tx) => {
      const updated = await tx
        .update(authSessions)
        .set({
          tokenHash: newTokenHash,
          expiresAt,
          userAgent: metadata.userAgent,
          ipAddress: metadata.ipAddress,
        })
        .where(
          and(
            eq(authSessions.id, request.auth!.sessionId),
            eq(authSessions.tokenHash, oldTokenHash),
            isNull(authSessions.revokedAt),
            gt(authSessions.expiresAt, now),
          ),
        )
        .returning({ id: authSessions.id });

      if (updated.length === 0) return false;

      await tx.insert(auditLogs).values({
        actorId: request.auth!.userId,
        action: 'auth.session_refreshed',
        entityType: 'auth_session',
        entityId: request.auth!.sessionId,
        context: {},
      });

      return true;
    });

    if (!rotated) {
      clearSessionCookie(response);
      response.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Your session is invalid or has expired.' } });
      return;
    }

    setSessionCookie(response, newToken, expiresAt);
    response.status(200).json({
      data: {
        user: {
          id: request.auth.userId,
          email: request.auth.email,
          displayName: request.auth.displayName,
          roles: request.auth.roles,
        },
        expiresAt: expiresAt.toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/logout', requireTrustedOrigin, async (request, response, next) => {
  try {
    const token = readSessionToken(request.headers.cookie);
    if (token) {
      const tokenHash = hashSessionToken(token);
      const [revoked] = await db
        .update(authSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(authSessions.tokenHash, tokenHash), isNull(authSessions.revokedAt)))
        .returning({ id: authSessions.id, userId: authSessions.userId });

      if (revoked) {
        await db.insert(auditLogs).values({
          actorId: revoked.userId,
          action: 'auth.logout',
          entityType: 'auth_session',
          entityId: revoked.id,
          context: {},
        });
      }
    }

    clearSessionCookie(response);
    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.get('/me', requireAuthenticatedUser, (request, response) => {
  const principal = request.auth!;
  response.status(200).json({
    data: {
      user: {
        id: principal.userId,
        email: principal.email,
        displayName: principal.displayName,
        roles: principal.roles,
      },
      session: { id: principal.sessionId },
    },
  });
});

export { router as authRouter };
