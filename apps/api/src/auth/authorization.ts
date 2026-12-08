import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import { db } from '@edusphere/database/client';
import { courseMembers, courses } from '@edusphere/database/schema';
import type { AppRole, AuthPrincipal } from './types.js';
import { findPrincipalByToken, readSessionToken } from './session.js';

export const requireAuthenticatedUser: RequestHandler = async (request, response, next) => {
  try {
    const token = readSessionToken(request.headers.cookie);
    if (!token) {
      response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in is required.' } });
      return;
    }

    const principal = await findPrincipalByToken(token);
    if (!principal) {
      response.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Your session is invalid or has expired.' } });
      return;
    }

    request.auth = principal;
    next();
  } catch (error) {
    next(error);
  }
};

export function requireAnyRole(...allowedRoles: AppRole[]): RequestHandler {
  return (request, response, next) => {
    if (!request.auth) {
      response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in is required.' } });
      return;
    }

    if (!allowedRoles.some((role) => request.auth?.roles.includes(role))) {
      response.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have permission to perform this action.' } });
      return;
    }

    next();
  };
}

export async function canManageCourse(principal: AuthPrincipal, courseId: string): Promise<boolean> {
  if (principal.roles.includes('administrator')) return true;
  if (!principal.roles.some((role) => role === 'instructor' || role === 'course_author')) return false;

  const [course] = await db
    .select({ ownerId: courses.ownerId })
    .from(courses)
    .where(and(eq(courses.id, courseId), isNull(courses.deletedAt)))
    .limit(1);

  if (!course) return false;
  if (course.ownerId === principal.userId) return true;

  const [membership] = await db
    .select({ courseId: courseMembers.courseId })
    .from(courseMembers)
    .where(
      and(
        eq(courseMembers.courseId, courseId),
        eq(courseMembers.userId, principal.userId),
        inArray(courseMembers.role, ['instructor', 'course_author']),
      ),
    )
    .limit(1);

  return Boolean(membership);
}

export async function canAssessCourse(principal: AuthPrincipal, courseId: string): Promise<boolean> {
  if (principal.roles.includes('administrator')) return true;
  if (!principal.roles.includes('assessor')) return false;

  const [membership] = await db
    .select({ courseId: courseMembers.courseId })
    .from(courseMembers)
    .where(
      and(
        eq(courseMembers.courseId, courseId),
        eq(courseMembers.userId, principal.userId),
        eq(courseMembers.role, 'assessor'),
      ),
    )
    .limit(1);

  return Boolean(membership);
}

export function requireCourseManager(parameterName = 'courseId'): RequestHandler {
  return async (request, response, next) => {
    try {
      if (!request.auth) {
        response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in is required.' } });
        return;
      }
      const parameterValue = request.params[parameterName];
      const courseId = typeof parameterValue === 'string' ? parameterValue : undefined;
      if (!courseId || !(await canManageCourse(request.auth, courseId))) {
        response.status(403).json({ error: { code: 'FORBIDDEN', message: 'You cannot manage this course.' } });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireCourseAssessor(parameterName = 'courseId'): RequestHandler {
  return async (request, response, next) => {
    try {
      if (!request.auth) {
        response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in is required.' } });
        return;
      }
      const parameterValue = request.params[parameterName];
      const courseId = typeof parameterValue === 'string' ? parameterValue : undefined;
      if (!courseId || !(await canAssessCourse(request.auth, courseId))) {
        response.status(403).json({ error: { code: 'FORBIDDEN', message: 'You are not assigned to assess this course.' } });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
