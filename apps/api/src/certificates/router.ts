import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import { certificates, courseVersions, courses, enrollments, users } from '@edusphere/database/schema';
import { requireAnyRole, requireAuthenticatedUser } from '../auth/authorization.js';
import { synchronizeEnrollmentCompletion } from '../learning/completion.js';

const router = Router();
const configuredOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;
router.use((_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
});

const requireTrustedOrigin: RequestHandler = (request, response, next) => {
  if (request.get('origin') !== configuredOrigin) {
    response.status(403).json({ error: { code: 'UNTRUSTED_ORIGIN', message: 'This request did not originate from the configured EduSphere web application.' } });
    return;
  }
  next();
};
const requireLearner = [requireAuthenticatedUser, requireAnyRole('learner')];

router.get('/enrollments/:enrollmentId/eligibility', ...requireLearner, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const [ownedEnrollment] = await db.select({ id: enrollments.id }).from(enrollments)
      .where(and(
        eq(enrollments.id, enrollmentId),
        eq(enrollments.userId, request.auth!.userId),
      )).limit(1);
    if (!ownedEnrollment) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An enrollment for this learner was not found.' } });
      return;
    }
    const completion = await synchronizeEnrollmentCompletion(enrollmentId);
    if (!completion || completion.enrollment.userId !== request.auth!.userId) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An enrollment for this learner was not found.' } });
      return;
    }
    response.status(200).json({ data: completion });
  } catch (error) {
    next(error);
  }
});

router.post('/enrollments/:enrollmentId/issue', ...requireLearner, requireTrustedOrigin, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const [ownedEnrollment] = await db.select({ id: enrollments.id }).from(enrollments)
      .where(and(
        eq(enrollments.id, enrollmentId),
        eq(enrollments.userId, request.auth!.userId),
      )).limit(1);
    if (!ownedEnrollment) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An enrollment for this learner was not found.' } });
      return;
    }
    const completion = await synchronizeEnrollmentCompletion(enrollmentId);
    if (!completion || completion.enrollment.userId !== request.auth!.userId) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An enrollment for this learner was not found.' } });
      return;
    }
    if (!completion.eligible || completion.enrollment.status !== 'completed') {
      response.status(409).json({
        error: {
          code: 'CERTIFICATE_NOT_ELIGIBLE',
          message: 'Complete every lesson and pass each required assessment before issuing a certificate.',
          requirements: {
            remainingLessonIds: completion.lessons.remainingLessonIds,
            remainingAssessmentVersionIds: completion.assessments.remainingAssessmentVersionIds,
          },
        },
      });
      return;
    }
    if (completion.certificate?.revokedAt) {
      response.status(409).json({ error: { code: 'CERTIFICATE_REVOKED', message: 'A previously issued certificate was revoked after completion requirements changed. Contact the course administrator.' } });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [enrollment] = await tx.select().from(enrollments).where(and(
        eq(enrollments.id, enrollmentId),
        eq(enrollments.userId, request.auth!.userId),
        eq(enrollments.status, 'completed'),
      )).for('update').limit(1);
      if (!enrollment) return { error: 'CERTIFICATE_NOT_ELIGIBLE' as const };

      const [existing] = await tx.select().from(certificates)
        .where(eq(certificates.enrollmentId, enrollmentId)).limit(1);
      if (existing) {
        if (existing.revokedAt) return { error: 'CERTIFICATE_REVOKED' as const };
        return { certificate: existing, alreadyIssued: true };
      }

      const [course] = await tx.select({
        courseTitle: courseVersions.title,
        versionNumber: courseVersions.versionNumber,
        courseSlug: courses.slug,
        learnerName: users.displayName,
      }).from(enrollments)
        .innerJoin(courseVersions, eq(courseVersions.id, enrollments.courseVersionId))
        .innerJoin(courses, eq(courses.id, enrollments.courseId))
        .innerJoin(users, eq(users.id, enrollments.userId))
        .where(eq(enrollments.id, enrollmentId))
        .limit(1);
      if (!course) return { error: 'CERTIFICATE_NOT_ELIGIBLE' as const };

      const certificateNumber = 'EDU-' + new Date().getUTCFullYear() + '-' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
      const [certificate] = await tx.insert(certificates).values({
        enrollmentId,
        courseId: enrollment.courseId,
        courseVersionId: enrollment.courseVersionId,
        certificateNumber,
        issuedBy: null,
        snapshot: {
          learnerName: course.learnerName,
          courseTitle: course.courseTitle,
          courseSlug: course.courseSlug,
          courseVersion: course.versionNumber,
          completedAt: enrollment.completedAt?.toISOString() ?? new Date().toISOString(),
        },
      }).returning();
      return { certificate, alreadyIssued: false };
    });

    if ('error' in result) {
      const revoked = result.error === 'CERTIFICATE_REVOKED';
      response.status(revoked ? 409 : 409).json({
        error: { code: result.error, message: revoked ? 'A previously issued certificate was revoked after completion requirements changed.' : 'The enrollment is no longer eligible for a certificate.' },
      });
      return;
    }
    response.status(result.alreadyIssued ? 200 : 201).json({
      data: {
        certificate: {
          id: result.certificate.id,
          certificateNumber: result.certificate.certificateNumber,
          issuedAt: result.certificate.issuedAt,
          revokedAt: result.certificate.revokedAt,
          snapshot: result.certificate.snapshot,
        },
        alreadyIssued: result.alreadyIssued,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/verify/:certificateNumber', async (request, response, next) => {
  try {
    const certificateNumber = request.params.certificateNumber as string;
    const [certificate] = await db.select({
      certificateNumber: certificates.certificateNumber,
      issuedAt: certificates.issuedAt,
      revokedAt: certificates.revokedAt,
      snapshot: certificates.snapshot,
    }).from(certificates)
      .where(eq(certificates.certificateNumber, certificateNumber))
      .limit(1);
    if (!certificate) {
      response.status(404).json({ error: { code: 'CERTIFICATE_NOT_FOUND', message: 'No certificate matches this number.' } });
      return;
    }
    response.status(200).json({
      data: {
        certificateNumber: certificate.certificateNumber,
        issuedAt: certificate.issuedAt,
        valid: certificate.revokedAt === null,
        revokedAt: certificate.revokedAt,
        snapshot: certificate.snapshot,
      },
    });
  } catch (error) {
    next(error);
  }
});

export { router as certificatesRouter };
