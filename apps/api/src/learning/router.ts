import { Router, type RequestHandler } from 'express';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import {
  courses, courseVersions, enrollments, lessons, lessonPrerequisites,
  lessonProgress, topics,
} from '@edusphere/database/schema';
import { requireAnyRole, requireAuthenticatedUser } from '../auth/authorization.js';

const router = Router();
const configuredOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;

router.use((_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

const requireLearner = [requireAuthenticatedUser, requireAnyRole('learner')];

async function findOwnedEnrollment(enrollmentId: string, userId: string) {
  const [enrollment] = await db.select().from(enrollments).where(and(
    eq(enrollments.id, enrollmentId),
    eq(enrollments.userId, userId),
    inArray(enrollments.status, ['active', 'completed']),
  )).limit(1);
  return enrollment ?? null;
}

async function findLockedPrerequisites(enrollmentId: string, courseVersionId: string, lessonId: string) {
  const prerequisites = await db.select({ lessonId: lessonPrerequisites.prerequisiteLessonId })
    .from(lessonPrerequisites)
    .where(and(
      eq(lessonPrerequisites.courseVersionId, courseVersionId),
      eq(lessonPrerequisites.lessonId, lessonId),
    ));
  if (prerequisites.length === 0) return [];
  const prerequisiteIds = prerequisites.map((item) => item.lessonId);
  const completed = await db.select({ lessonId: lessonProgress.lessonId })
    .from(lessonProgress)
    .where(and(
      eq(lessonProgress.enrollmentId, enrollmentId),
      eq(lessonProgress.status, 'completed'),
      inArray(lessonProgress.lessonId, prerequisiteIds),
    ));
  const completedIds = new Set(completed.map((item) => item.lessonId));
  return prerequisiteIds.filter((id) => !completedIds.has(id));
}

router.get('/enrollments', ...requireLearner, async (request, response, next) => {
  try {
    const rows = await db.select({
      id: enrollments.id,
      courseId: enrollments.courseId,
      courseVersionId: enrollments.courseVersionId,
      status: enrollments.status,
      enrolledAt: enrollments.enrolledAt,
      completedAt: enrollments.completedAt,
      slug: courses.slug,
      title: courseVersions.title,
      description: courseVersions.description,
      versionNumber: courseVersions.versionNumber,
    }).from(enrollments)
      .innerJoin(courses, eq(courses.id, enrollments.courseId))
      .innerJoin(courseVersions, eq(courseVersions.id, enrollments.courseVersionId))
      .where(and(
        eq(enrollments.userId, request.auth!.userId),
        inArray(enrollments.status, ['active', 'completed']),
        isNull(courses.deletedAt),
      ))
      .orderBy(desc(enrollments.enrolledAt));

    if (rows.length === 0) {
      response.status(200).json({ data: { enrollments: [] } });
      return;
    }

    const enrollmentIds = rows.map((row) => row.id);
    const versionIds = [...new Set(rows.map((row) => row.courseVersionId))];
    const progressRows = await db.select({
      enrollmentId: lessonProgress.enrollmentId,
      status: lessonProgress.status,
    }).from(lessonProgress).where(inArray(lessonProgress.enrollmentId, enrollmentIds));
    const lessonRows = await db.select({
      courseVersionId: lessons.courseVersionId,
      id: lessons.id,
    }).from(lessons).where(inArray(lessons.courseVersionId, versionIds));

    const totals = new Map<string, number>();
    for (const lesson of lessonRows) totals.set(lesson.courseVersionId, (totals.get(lesson.courseVersionId) ?? 0) + 1);
    const completed = new Map<string, number>();
    for (const progress of progressRows) {
      if (progress.status === 'completed') {
        completed.set(progress.enrollmentId, (completed.get(progress.enrollmentId) ?? 0) + 1);
      }
    }

    response.status(200).json({
      data: {
        enrollments: rows.map((row) => {
          const totalLessons = totals.get(row.courseVersionId) ?? 0;
          const completedLessons = completed.get(row.id) ?? 0;
          return {
            id: row.id,
            courseId: row.courseId,
            courseVersionId: row.courseVersionId,
            status: row.status,
            enrolledAt: row.enrolledAt,
            completedAt: row.completedAt,
            course: {
              slug: row.slug,
              title: row.title,
              description: row.description,
              versionNumber: row.versionNumber,
            },
            progress: {
              totalLessons,
              completedLessons,
              percentage: totalLessons === 0 ? 0 : Math.round((completedLessons / totalLessons) * 100),
            },
          };
        }),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/courses/:courseId/enroll', ...requireLearner, requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const [course] = await db.select({
      id: courses.id,
      visibility: courses.visibility,
    }).from(courses).where(and(eq(courses.id, courseId), isNull(courses.deletedAt))).limit(1);

    if (!course || course.visibility !== 'public') {
      response.status(404).json({ error: { code: 'COURSE_NOT_AVAILABLE', message: 'This published course is not available for enrollment.' } });
      return;
    }

    const [version] = await db.select({
      id: courseVersions.id,
      title: courseVersions.title,
      versionNumber: courseVersions.versionNumber,
    }).from(courseVersions).where(and(
      eq(courseVersions.courseId, courseId),
      eq(courseVersions.status, 'published'),
    )).orderBy(desc(courseVersions.versionNumber)).limit(1);

    if (!version) {
      response.status(409).json({ error: { code: 'COURSE_NOT_PUBLISHED', message: 'This course does not have a published version.' } });
      return;
    }

    const result = await db.transaction(async (tx) => {
      let [enrollment] = await tx.insert(enrollments).values({
        userId: request.auth!.userId,
        courseId,
        courseVersionId: version.id,
        status: 'active',
      }).onConflictDoNothing().returning();

      const newlyCreated = Boolean(enrollment);
      if (!enrollment) {
        [enrollment] = await tx.select().from(enrollments).where(and(
          eq(enrollments.userId, request.auth!.userId),
          eq(enrollments.courseVersionId, version.id),
        )).limit(1);
        if (!enrollment) throw new Error('Enrollment could not be retrieved after the idempotent insert.');
        if (enrollment.status === 'cancelled' || enrollment.status === 'expired') {
          [enrollment] = await tx.update(enrollments).set({
            status: 'active',
            completedAt: null,
            updatedAt: new Date(),
          }).where(eq(enrollments.id, enrollment.id)).returning();
        }
      }

      if (newlyCreated) {
        const courseLessons = await tx.select({ id: lessons.id }).from(lessons)
          .where(eq(lessons.courseVersionId, version.id));
        if (courseLessons.length === 0) throw new Error('A published course unexpectedly contains no lessons.');
        await tx.insert(lessonProgress).values(courseLessons.map((lesson) => ({
          enrollmentId: enrollment.id,
          lessonId: lesson.id,
          courseVersionId: version.id,
          status: 'not_started' as const,
          lastPositionSeconds: 0,
        })));
      }

      return { enrollment, newlyCreated };
    });

    response.status(result.newlyCreated ? 201 : 200).json({
      data: {
        enrollment: result.enrollment,
        course: { id: course.id, title: version.title, versionNumber: version.versionNumber },
        alreadyEnrolled: !result.newlyCreated,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/enrollments/:enrollmentId/lessons', ...requireLearner, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const enrollment = await findOwnedEnrollment(enrollmentId, request.auth!.userId);
    if (!enrollment) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An active enrollment for this course was not found.' } });
      return;
    }

    const [course] = await db.select({
      slug: courses.slug,
      title: courseVersions.title,
      description: courseVersions.description,
      versionNumber: courseVersions.versionNumber,
    }).from(courses)
      .innerJoin(courseVersions, eq(courseVersions.courseId, courses.id))
      .where(and(
        eq(courses.id, enrollment.courseId),
        eq(courseVersions.id, enrollment.courseVersionId),
      )).limit(1);

    const rows = await db.select({
      id: lessons.id,
      topicId: topics.id,
      topicTitle: topics.title,
      topicDescription: topics.description,
      topicPosition: topics.position,
      title: lessons.title,
      summary: lessons.summary,
      contentType: lessons.contentType,
      estimatedMinutes: lessons.estimatedMinutes,
      position: lessons.position,
      progressStatus: lessonProgress.status,
      lastPositionSeconds: lessonProgress.lastPositionSeconds,
      startedAt: lessonProgress.startedAt,
      completedAt: lessonProgress.completedAt,
    }).from(lessons)
      .innerJoin(topics, and(
        eq(topics.id, lessons.topicId),
        eq(topics.courseVersionId, lessons.courseVersionId),
      ))
      .leftJoin(lessonProgress, and(
        eq(lessonProgress.lessonId, lessons.id),
        eq(lessonProgress.enrollmentId, enrollment.id),
      ))
      .where(eq(lessons.courseVersionId, enrollment.courseVersionId))
      .orderBy(asc(topics.position), asc(lessons.position));

    const grouped = new Map<string, {
      id: string; title: string; description: string | null; position: number;
      lessons: typeof rows;
    }>();
    for (const row of rows) {
      let topic = grouped.get(row.topicId);
      if (!topic) {
        topic = {
          id: row.topicId,
          title: row.topicTitle,
          description: row.topicDescription,
          position: row.topicPosition,
          lessons: [],
        };
        grouped.set(row.topicId, topic);
      }
      topic.lessons.push(row);
    }

    response.status(200).json({
      data: {
        enrollment: { id: enrollment.id, status: enrollment.status, enrolledAt: enrollment.enrolledAt, completedAt: enrollment.completedAt },
        course,
        topics: [...grouped.values()].map((topic) => ({
          ...topic,
          lessons: topic.lessons.map((lesson) => ({
            id: lesson.id,
            title: lesson.title,
            summary: lesson.summary,
            contentType: lesson.contentType,
            estimatedMinutes: lesson.estimatedMinutes,
            position: lesson.position,
            progress: {
              status: lesson.progressStatus ?? 'not_started',
              lastPositionSeconds: lesson.lastPositionSeconds ?? 0,
              startedAt: lesson.startedAt,
              completedAt: lesson.completedAt,
            },
          })),
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/enrollments/:enrollmentId/lessons/:lessonId', ...requireLearner, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const lessonId = request.params.lessonId as string;
    const enrollment = await findOwnedEnrollment(enrollmentId, request.auth!.userId);
    if (!enrollment) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An active enrollment for this course was not found.' } });
      return;
    }

    const [lesson] = await db.select().from(lessons).where(and(
      eq(lessons.id, lessonId),
      eq(lessons.courseVersionId, enrollment.courseVersionId),
    )).limit(1);
    if (!lesson) {
      response.status(404).json({ error: { code: 'LESSON_NOT_FOUND', message: 'This lesson does not belong to the enrolled course version.' } });
      return;
    }

    const lockedPrerequisites = await findLockedPrerequisites(enrollment.id, enrollment.courseVersionId, lessonId);
    if (lockedPrerequisites.length > 0) {
      response.status(409).json({
        error: {
          code: 'LESSON_LOCKED',
          message: 'Complete the required earlier lesson before opening this lesson.',
          prerequisiteLessonIds: lockedPrerequisites,
        },
      });
      return;
    }

    const [progress] = await db.select().from(lessonProgress).where(and(
      eq(lessonProgress.enrollmentId, enrollment.id),
      eq(lessonProgress.lessonId, lessonId),
    )).limit(1);

    response.status(200).json({
      data: {
        lesson: {
          id: lesson.id,
          title: lesson.title,
          summary: lesson.summary,
          contentType: lesson.contentType,
          body: lesson.body,
          contentUrl: lesson.contentUrl,
          estimatedMinutes: lesson.estimatedMinutes,
          position: lesson.position,
          isPreview: lesson.isPreview,
        },
        progress: progress ?? {
          enrollmentId: enrollment.id,
          lessonId,
          status: 'not_started',
          lastPositionSeconds: 0,
          startedAt: null,
          completedAt: null,
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

router.patch('/enrollments/:enrollmentId/lessons/:lessonId/progress', ...requireLearner, requireTrustedOrigin, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const lessonId = request.params.lessonId as string;
    const body = isRecord(request.body) ? request.body : {};
    const status = body.status;
    const position = body.lastPositionSeconds === undefined ? 0 : Number(body.lastPositionSeconds);

    if ((status !== 'in_progress' && status !== 'completed') ||
      !Number.isInteger(position) || position < 0 || position > 2_147_483_647) {
      response.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Status must be in_progress or completed and position must be a non-negative whole number of seconds.' },
      });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [enrollment] = await tx.select().from(enrollments).where(and(
        eq(enrollments.id, enrollmentId),
        eq(enrollments.userId, request.auth!.userId),
        inArray(enrollments.status, ['active', 'completed']),
      )).limit(1);
      if (!enrollment) return { error: 'ENROLLMENT_NOT_FOUND' as const };

      const [lesson] = await tx.select({ id: lessons.id }).from(lessons).where(and(
        eq(lessons.id, lessonId),
        eq(lessons.courseVersionId, enrollment.courseVersionId),
      )).limit(1);
      if (!lesson) return { error: 'LESSON_NOT_FOUND' as const };

      const prerequisites = await tx.select({ prerequisiteLessonId: lessonPrerequisites.prerequisiteLessonId })
        .from(lessonPrerequisites).where(and(
          eq(lessonPrerequisites.courseVersionId, enrollment.courseVersionId),
          eq(lessonPrerequisites.lessonId, lessonId),
        ));
      if (prerequisites.length > 0) {
        const completed = await tx.select({ lessonId: lessonProgress.lessonId }).from(lessonProgress).where(and(
          eq(lessonProgress.enrollmentId, enrollment.id),
          eq(lessonProgress.status, 'completed'),
          inArray(lessonProgress.lessonId, prerequisites.map((item) => item.prerequisiteLessonId)),
        ));
        const completedIds = new Set(completed.map((item) => item.lessonId));
        if (prerequisites.some((item) => !completedIds.has(item.prerequisiteLessonId))) {
          return { error: 'LESSON_LOCKED' as const };
        }
      }

      const [existing] = await tx.select().from(lessonProgress).where(and(
        eq(lessonProgress.enrollmentId, enrollment.id),
        eq(lessonProgress.lessonId, lessonId),
      )).limit(1);

      const now = new Date();
      const nextStatus = existing?.status === 'completed' ? 'completed' : status;
      if (existing) {
        const [progress] = await tx.update(lessonProgress).set({
          status: nextStatus,
          lastPositionSeconds: Math.max(existing.lastPositionSeconds, position),
          startedAt: existing.startedAt ?? now,
          completedAt: existing.completedAt ?? (nextStatus === 'completed' ? now : null),
          updatedAt: now,
        }).where(and(
          eq(lessonProgress.enrollmentId, enrollment.id),
          eq(lessonProgress.lessonId, lessonId),
        )).returning();
        // The lesson-progress row is the durable source of truth for completion.
        const allProgress = await tx.select({ status: lessonProgress.status }).from(lessonProgress)
          .where(eq(lessonProgress.enrollmentId, enrollment.id));
        const completedAll = allProgress.length > 0 && allProgress.every((item) => item.status === 'completed');
        const [updatedEnrollment] = completedAll && enrollment.status !== 'completed'
          ? await tx.update(enrollments).set({ status: 'completed', completedAt: now, updatedAt: now })
            .where(eq(enrollments.id, enrollment.id)).returning()
          : [enrollment];
        return { progress, enrollment: updatedEnrollment, error: null };
      }

      const [progress] = await tx.insert(lessonProgress).values({
        enrollmentId: enrollment.id,
        lessonId,
        courseVersionId: enrollment.courseVersionId,
        status,
        lastPositionSeconds: position,
        startedAt: now,
        completedAt: status === 'completed' ? now : null,
        updatedAt: now,
      }).returning();
      const allProgress = await tx.select({ status: lessonProgress.status }).from(lessonProgress)
        .where(eq(lessonProgress.enrollmentId, enrollment.id));
      const completedAll = allProgress.length > 0 && allProgress.every((item) => item.status === 'completed');
      const [updatedEnrollment] = completedAll && enrollment.status !== 'completed'
        ? await tx.update(enrollments).set({ status: 'completed', completedAt: now, updatedAt: now })
          .where(eq(enrollments.id, enrollment.id)).returning()
        : [enrollment];
      return { progress, enrollment: updatedEnrollment, error: null };
    });

    if (updated.error) {
      const notFound = updated.error === 'ENROLLMENT_NOT_FOUND' || updated.error === 'LESSON_NOT_FOUND';
      response.status(notFound ? 404 : 409).json({
        error: {
          code: updated.error,
          message: updated.error === 'LESSON_LOCKED'
            ? 'Complete the required earlier lesson before recording progress.'
            : updated.error === 'LESSON_NOT_FOUND'
              ? 'This lesson does not belong to the enrolled course version.'
              : 'An active enrollment for this course was not found.',
        },
      });
      return;
    }

    response.status(200).json({ data: { progress: updated.progress, enrollment: updated.enrollment } });
  } catch (error) {
    next(error);
  }
});

export { router as learningRouter };
