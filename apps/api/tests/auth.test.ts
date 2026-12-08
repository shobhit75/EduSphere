import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { app } from '../src/app.js';
import { closeDatabase, db } from '@edusphere/database/client';
import { authSessions, courseMembers, courses, users } from '@edusphere/database/schema';
import { hashSessionToken } from '../src/auth/session.js';
import { canAssessCourse, canManageCourse } from '../src/auth/authorization.js';
import type { AppRole, AuthPrincipal } from '../src/auth/types.js';

const webOrigin = 'http://localhost:3000';
const unique = randomUUID();
const learnerEmail = 'learner-' + unique + '@test.edusphere.local';
const learnerPassword = 'Correct Horse Battery 42!';

let registrationCookie = '';
let rotatedCookie = '';
let courseId = '';
const createdUserIds: string[] = [];

function cookiePair(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const first = Array.isArray(header) ? header[0] : header;
  if (typeof first !== 'string') throw new Error('Expected an authentication cookie in the response.');
  return first.split(';')[0];
}

function principal(userId: string, email: string, displayName: string, roles: AppRole[]): AuthPrincipal {
  return { sessionId: 'test-session', userId, email, displayName, roles };
}

describe('authentication and authorization', () => {

  it('returns configured sign-in options without exposing provider credentials', async () => {
    const response = await request(app).get('/api/v1/auth/config').expect(200);
    expect(response.body.data.auth).toMatchObject({
      localPasswordEnabled: true,
      oidcEnabled: false,
      providerName: expect.any(String),
    });
    if (process.env.OIDC_CLIENT_SECRET) expect(JSON.stringify(response.body)).not.toContain(process.env.OIDC_CLIENT_SECRET);
  });

  it('registers a learner and ignores any requested privileged role', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', webOrigin)
      .send({
        email: learnerEmail.toUpperCase(),
        displayName: 'Integration Learner',
        password: learnerPassword,
        role: 'administrator',
      })
      .expect(201);

    registrationCookie = cookiePair(response);
    expect(response.headers['set-cookie']).toBeDefined();
    expect(String(response.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(response.headers['set-cookie'])).toContain('SameSite=Lax');
    expect(response.body.data.user.email).toBe(learnerEmail);
    expect(response.body.data.user.roles).toEqual(['learner']);
    expect(response.body.data.user.passwordHash).toBeUndefined();

    const storedSession = await db
      .select({ tokenHash: authSessions.tokenHash })
      .from(authSessions)
      .where(eq(authSessions.userId, response.body.data.user.id))
      .limit(1);

    const token = registrationCookie.split('=')[1];
    expect(storedSession).toHaveLength(1);
    expect(storedSession[0].tokenHash).toBe(hashSessionToken(token));
    expect(storedSession[0].tokenHash).not.toBe(token);

    createdUserIds.push(response.body.data.user.id);
  });

  it('rejects duplicate email addresses', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', webOrigin)
      .send({
        email: learnerEmail,
        displayName: 'Duplicate Learner',
        password: learnerPassword,
      })
      .expect(409);

    expect(response.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('rejects authentication writes from an untrusted origin', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://attacker.example')
      .send({ email: learnerEmail, password: learnerPassword })
      .expect(403);

    expect(response.body.error.code).toBe('UNTRUSTED_ORIGIN');
  });

  it('returns the current user from a valid session cookie', async () => {
    const response = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', registrationCookie)
      .expect(200);

    expect(response.body.data.user.email).toBe(learnerEmail);
    expect(response.body.data.user.roles).toEqual(['learner']);
    expect(response.body.data.session.id).toBeTruthy();
  });

  it('logs in with normalized email and creates a fresh session', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', webOrigin)
      .send({ email: '  ' + learnerEmail.toUpperCase() + '  ', password: learnerPassword })
      .expect(200);

    expect(response.body.data.user.roles).toEqual(['learner']);
    expect(cookiePair(response)).not.toBe(registrationCookie);
  });

  it.skipIf(!process.env.EDUSPHERE_DEMO_PASSWORD)('authenticates each provisioned demo role and loads its role-scoped workspace data', async () => {
    const accounts = [
      { email: 'instructor@edusphere.local', role: 'instructor' },
      { email: 'learner@edusphere.local', role: 'learner' },
      { email: 'assessor@edusphere.local', role: 'assessor' },
    ] as const;

    for (const account of accounts) {
      const login = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', webOrigin)
        .send({ email: account.email, password: process.env.EDUSPHERE_DEMO_PASSWORD })
        .expect(200);

      expect(login.body.data.user.roles).toContain(account.role);
      const cookie = cookiePair(login);
      const session = await request(app)
        .get('/api/v1/auth/me')
        .set('Cookie', cookie)
        .expect(200);
      expect(session.body.data.user.id).toBe(login.body.data.user.id);

      if (account.role === 'instructor') {
        const courses = await request(app)
          .get('/api/v1/courses/mine')
          .set('Cookie', cookie)
          .expect(200);
        expect(courses.body.data.courses.length).toBeGreaterThan(0);
      } else if (account.role === 'learner') {
        const enrollments = await request(app)
          .get('/api/v1/learning/enrollments')
          .set('Cookie', cookie)
          .expect(200);
        expect(enrollments.body.data.enrollments.length).toBeGreaterThan(0);
      } else {
        const assigned = await request(app)
          .get('/api/v1/assessments/assessor/courses')
          .set('Cookie', cookie)
          .expect(200);
        expect(assigned.body.data.courses.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects an incorrect password with a generic credential error', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', webOrigin)
      .send({ email: learnerEmail, password: 'This is the wrong password' })
      .expect(401);

    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rotates session tokens during refresh and invalidates the old token', async () => {
    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Origin', webOrigin)
      .set('Cookie', registrationCookie)
      .expect(200);

    rotatedCookie = cookiePair(response);
    expect(rotatedCookie).not.toBe(registrationCookie);
    expect(response.body.data.user.roles).toEqual(['learner']);

    await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', registrationCookie)
      .expect(401);

    await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', rotatedCookie)
      .expect(200);
  });

  it('revokes the session on logout', async () => {
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', webOrigin)
      .set('Cookie', rotatedCookie)
      .expect(204);

    await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', rotatedCookie)
      .expect(401);
  });

  it('enforces course ownership and explicit course-role assignments', async () => {
    const [owner] = await db.insert(users).values({
      email: 'owner-' + unique + '@test.edusphere.local',
      displayName: 'Course Owner',
      status: 'active',
    }).returning({ id: users.id });
    const [author] = await db.insert(users).values({
      email: 'author-' + unique + '@test.edusphere.local',
      displayName: 'Course Author',
      status: 'active',
    }).returning({ id: users.id });
    const [assessor] = await db.insert(users).values({
      email: 'assessor-' + unique + '@test.edusphere.local',
      displayName: 'Course Assessor',
      status: 'active',
    }).returning({ id: users.id });

    createdUserIds.push(owner.id, author.id, assessor.id);

    const [course] = await db.insert(courses).values({
      slug: 'authz-' + unique,
      ownerId: owner.id,
      visibility: 'private',
    }).returning({ id: courses.id });
    courseId = course.id;

    const ownerPrincipal = principal(owner.id, 'owner-' + unique + '@test.edusphere.local', 'Course Owner', ['instructor']);
    const authorPrincipal = principal(author.id, 'author-' + unique + '@test.edusphere.local', 'Course Author', ['course_author']);
    const assessorPrincipal = principal(assessor.id, 'assessor-' + unique + '@test.edusphere.local', 'Course Assessor', ['assessor']);

    expect(await canManageCourse(ownerPrincipal, course.id)).toBe(true);
    expect(await canManageCourse(authorPrincipal, course.id)).toBe(false);
    expect(await canAssessCourse(assessorPrincipal, course.id)).toBe(false);

    await db.insert(courseMembers).values([
      { courseId: course.id, userId: author.id, role: 'course_author' },
      { courseId: course.id, userId: assessor.id, role: 'assessor' },
    ]);

    expect(await canManageCourse(authorPrincipal, course.id)).toBe(true);
    expect(await canAssessCourse(assessorPrincipal, course.id)).toBe(true);
    expect(await canManageCourse(assessorPrincipal, course.id)).toBe(false);

    const administrator = principal(randomUUID(), 'admin@example.test', 'Admin', ['administrator']);
    expect(await canManageCourse(administrator, course.id)).toBe(true);
    expect(await canAssessCourse(administrator, course.id)).toBe(true);
  });
});

afterAll(async () => {
  if (courseId) await db.delete(courses).where(eq(courses.id, courseId));
  if (createdUserIds.length > 0) await db.delete(users).where(inArray(users.id, createdUserIds));
  await closeDatabase();
});
