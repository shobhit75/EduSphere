import { Router, type RequestHandler } from 'express';
import { and, asc, desc, eq, inArray, isNull, max, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '@edusphere/database/client';
import { courseMembers, courseVersions, courses, lessonContentTypeEnum, lessons, topics, users } from '@edusphere/database/schema';
import { requireAnyRole, requireAuthenticatedUser, requireCourseManager } from '../auth/authorization.js';

const router = Router();
const configuredOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;
const allowedLessonTypes = new Set<string>(lessonContentTypeEnum.enumValues);

router.use((_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function requiredText(value: unknown, maximumLength: number): string | null {
  if (typeof value !== 'string') return null;
  const parsed = value.trim();
  return parsed && parsed.length <= maximumLength ? parsed : null;
}
function optionalText(value: unknown, maximumLength: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return null;
  const parsed = value.trim();
  return parsed.length <= maximumLength ? parsed || null : null;
}
function makeSlug(title: string): string {
  const base = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 140);
  return (base || 'course') + '-' + randomUUID().slice(0, 8);
}
const requireTrustedOrigin: RequestHandler = (request, response, next) => {
  const origin = request.get('origin');
  if (!origin || origin !== configuredOrigin) {
    response.status(403).json({ error: { code: 'UNTRUSTED_ORIGIN', message: 'This request did not originate from the configured EduSphere web application.' } });
    return;
  }
  next();
};
const requireCourseAuthor = [
  requireAuthenticatedUser,
  requireAnyRole('instructor', 'course_author', 'administrator'),
] as const;

router.get('/catalog', async (_request, response, next) => {
  try {
    const rows = await db.select({
      id: courses.id, slug: courses.slug, visibility: courses.visibility,
      title: courseVersions.title, description: courseVersions.description,
      versionNumber: courseVersions.versionNumber, publishedAt: courseVersions.publishedAt,
      instructorName: users.displayName,
    }).from(courseVersions)
      .innerJoin(courses, eq(courseVersions.courseId, courses.id))
      .innerJoin(users, eq(courses.ownerId, users.id))
      .where(and(eq(courses.visibility, 'public'), eq(courseVersions.status, 'published'), isNull(courses.deletedAt)))
      .orderBy(desc(courseVersions.publishedAt), asc(courseVersions.title));
    response.status(200).json({ data: { courses: rows } });
  } catch (error) { next(error); }
});

router.get('/catalog/:slug', async (request, response, next) => {
  try {
    const slug = request.params.slug as string;
    const [row] = await db.select({
      id: courses.id, slug: courses.slug, visibility: courses.visibility,
      instructorName: users.displayName, title: courseVersions.title,
      description: courseVersions.description, versionId: courseVersions.id,
      versionNumber: courseVersions.versionNumber, publishedAt: courseVersions.publishedAt,
    }).from(courses)
      .innerJoin(courseVersions, eq(courseVersions.courseId, courses.id))
      .innerJoin(users, eq(courses.ownerId, users.id))
      .where(and(eq(courses.slug, slug), eq(courses.visibility, 'public'), eq(courseVersions.status, 'published'), isNull(courses.deletedAt)))
      .orderBy(desc(courseVersions.versionNumber)).limit(1);

    if (!row) {
      response.status(404).json({ error: { code: 'COURSE_NOT_FOUND', message: 'Published course not found.' } });
      return;
    }
    const topicRows = await db.select({
      id: topics.id, title: topics.title, description: topics.description, position: topics.position,
    }).from(topics).where(eq(topics.courseVersionId, row.versionId)).orderBy(asc(topics.position));
    const lessonRows = await db.select({
      id: lessons.id, topicId: lessons.topicId, title: lessons.title, summary: lessons.summary,
      contentType: lessons.contentType,
      estimatedMinutes: lessons.estimatedMinutes, position: lessons.position, isPreview: lessons.isPreview,
    }).from(lessons).where(eq(lessons.courseVersionId, row.versionId)).orderBy(asc(lessons.position));

    response.status(200).json({
      data: {
        course: {
          id: row.id, slug: row.slug, visibility: row.visibility, title: row.title,
          description: row.description, instructorName: row.instructorName,
          versionNumber: row.versionNumber, publishedAt: row.publishedAt,
        },
        topics: topicRows.map((topic) => ({ ...topic, lessons: lessonRows.filter((lesson) => lesson.topicId === topic.id) })),
      },
    });
  } catch (error) { next(error); }
});

router.get('/mine', ...requireCourseAuthor, async (request, response, next) => {
  try {
    const memberships = await db.select({ courseId: courseMembers.courseId }).from(courseMembers)
      .where(and(eq(courseMembers.userId, request.auth!.userId), inArray(courseMembers.role, ['instructor', 'course_author'])));
    const membershipIds = memberships.map((row) => row.courseId);
    const rows = await db.select({
      id: courses.id, slug: courses.slug, visibility: courses.visibility,
      updatedAt: courses.updatedAt, ownerId: courses.ownerId,
    }).from(courses).where(and(
      isNull(courses.deletedAt),
      or(eq(courses.ownerId, request.auth!.userId), inArray(courses.id, membershipIds)),
    )).orderBy(desc(courses.updatedAt));
    response.status(200).json({ data: { courses: rows } });
  } catch (error) { next(error); }
});

router.post('/', ...requireCourseAuthor, requireTrustedOrigin, async (request, response, next) => {
  try {
    const body = isRecord(request.body) ? request.body : {};
    const title = requiredText(body.title, 220);
    const description = optionalText(body.description, 10_000);
    if (!title || (body.description !== undefined && description === null)) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'A course title of 1–220 characters and an optional description up to 10,000 characters are required.' } });
      return;
    }
    const course = await db.transaction(async (tx) => {
      const [createdCourse] = await tx.insert(courses).values({
        slug: makeSlug(title), ownerId: request.auth!.userId, visibility: 'private',
      }).returning();
      const [version] = await tx.insert(courseVersions).values({
        courseId: createdCourse.id, versionNumber: 1, title, description,
        status: 'draft', createdBy: request.auth!.userId,
      }).returning();
      return { ...createdCourse, version };
    });
    response.status(201).json({ data: { course } });
  } catch (error) { next(error); }
});

router.get('/:courseId/studio', requireAuthenticatedUser, requireCourseManager(), async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const [course] = await db.select().from(courses)
      .where(and(eq(courses.id, courseId), isNull(courses.deletedAt))).limit(1);
    if (!course) {
      response.status(404).json({ error: { code: 'COURSE_NOT_FOUND', message: 'Course not found.' } });
      return;
    }
    const [version] = await db.select().from(courseVersions)
      .where(eq(courseVersions.courseId, courseId)).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!version) {
      response.status(404).json({ error: { code: 'COURSE_VERSION_NOT_FOUND', message: 'Course version not found.' } });
      return;
    }
    const topicRows = await db.select().from(topics)
      .where(eq(topics.courseVersionId, version.id)).orderBy(asc(topics.position));
    const lessonRows = await db.select().from(lessons)
      .where(eq(lessons.courseVersionId, version.id)).orderBy(asc(lessons.position));
    response.status(200).json({
      data: { course, version, topics: topicRows.map((topic) => ({ ...topic, lessons: lessonRows.filter((lesson) => lesson.topicId === topic.id) })) },
    });
  } catch (error) { next(error); }
});

router.post('/:courseId/topics', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const body = isRecord(request.body) ? request.body : {};
    const title = requiredText(body.title, 220);
    const description = optionalText(body.description, 10_000);
    if (!title || (body.description !== undefined && description === null)) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a valid topic title and optional description.' } });
      return;
    }
    const [version] = await db.select({ id: courseVersions.id }).from(courseVersions)
      .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
      .orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!version) {
      response.status(409).json({ error: { code: 'NO_EDITABLE_DRAFT', message: 'This course has no editable draft version.' } });
      return;
    }
    const [lastPosition] = await db.select({ value: max(topics.position) }).from(topics)
      .where(eq(topics.courseVersionId, version.id));
    const [topic] = await db.insert(topics).values({
      courseVersionId: version.id, title, description, position: (lastPosition.value ?? 0) + 1,
    }).returning();
    await db.update(courses).set({ updatedAt: new Date() }).where(eq(courses.id, courseId));
    response.status(201).json({ data: { topic } });
  } catch (error) { next(error); }
});

router.post('/:courseId/topics/:topicId/lessons', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const topicId = request.params.topicId as string;
    const body = isRecord(request.body) ? request.body : {};
    const title = requiredText(body.title, 220);
    const summary = optionalText(body.summary, 10_000);
    const lessonBody = optionalText(body.body, 100_000);
    const contentUrl = optionalText(body.contentUrl, 2_000);
    const contentType = body.contentType === undefined ? 'text' : body.contentType;
    const estimatedMinutes = body.estimatedMinutes === undefined || body.estimatedMinutes === null || body.estimatedMinutes === ''
      ? null : Number(body.estimatedMinutes);

    if (!title || !allowedLessonTypes.has(String(contentType)) ||
      (body.summary !== undefined && summary === null) ||
      (body.body !== undefined && lessonBody === null) ||
      (body.contentUrl !== undefined && contentUrl === null) ||
      (estimatedMinutes !== null && (!Number.isInteger(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 1440)) ||
      (contentType === 'text' && !lessonBody) || (contentType !== 'text' && !contentUrl)) {
      response.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Provide a title, valid content type and content; estimated lesson time must be between 1 and 1,440 minutes.' },
      });
      return;
    }
    if (contentUrl) {
      try {
        const parsedUrl = new URL(contentUrl);
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('Unsupported URL protocol.');
      } catch {
        response.status(400).json({ error: { code: 'INVALID_CONTENT_URL', message: 'Lesson content URL must be a valid HTTP or HTTPS URL.' } });
        return;
      }
    }
    const [version] = await db.select({ id: courseVersions.id }).from(courseVersions)
      .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
      .orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!version) {
      response.status(409).json({ error: { code: 'NO_EDITABLE_DRAFT', message: 'This course has no editable draft version.' } });
      return;
    }
    const [topic] = await db.select({ id: topics.id }).from(topics)
      .where(and(eq(topics.id, topicId), eq(topics.courseVersionId, version.id))).limit(1);
    if (!topic) {
      response.status(404).json({ error: { code: 'TOPIC_NOT_FOUND', message: 'Topic not found in the current draft.' } });
      return;
    }
    const [lastPosition] = await db.select({ value: max(lessons.position) }).from(lessons)
      .where(eq(lessons.topicId, topicId));
    const [lesson] = await db.insert(lessons).values({
      courseVersionId: version.id, topicId, title, summary,
      contentType: contentType as typeof lessonContentTypeEnum.enumValues[number],
      body: lessonBody, contentUrl, estimatedMinutes,
      position: (lastPosition.value ?? 0) + 1, isPreview: body.isPreview === true,
    }).returning();
    await db.update(courses).set({ updatedAt: new Date() }).where(eq(courses.id, courseId));
    response.status(201).json({ data: { lesson } });
  } catch (error) { next(error); }
});

router.post('/:courseId/publish', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const result = await db.transaction(async (tx) => {
      const [version] = await tx.select().from(courseVersions)
        .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
        .orderBy(desc(courseVersions.versionNumber)).limit(1);
      if (!version) return { error: 'NO_EDITABLE_DRAFT' as const };

      const topicRows = await tx.select({ id: topics.id }).from(topics)
        .where(eq(topics.courseVersionId, version.id));
      if (topicRows.length === 0) return { error: 'TOPICS_REQUIRED' as const };
      const lessonRows = await tx.select({
        contentType: lessons.contentType, body: lessons.body, contentUrl: lessons.contentUrl,
      }).from(lessons).where(eq(lessons.courseVersionId, version.id));
      if (lessonRows.length === 0) return { error: 'LESSONS_REQUIRED' as const };
      if (lessonRows.some((lesson) => lesson.contentType === 'text' ? !lesson.body?.trim() : !lesson.contentUrl?.trim())) {
        return { error: 'LESSON_CONTENT_REQUIRED' as const };
      }

      const publishedAt = new Date();
      const [publishedVersion] = await tx.update(courseVersions)
        .set({ status: 'published', publishedAt, updatedAt: publishedAt })
        .where(and(eq(courseVersions.id, version.id), eq(courseVersions.status, 'draft')))
        .returning();
      if (!publishedVersion) return { error: 'NO_EDITABLE_DRAFT' as const };

      const [publishedCourse] = await tx.update(courses)
        .set({ visibility: 'public', updatedAt: publishedAt })
        .where(and(eq(courses.id, courseId), isNull(courses.deletedAt)))
        .returning({ id: courses.id, slug: courses.slug, visibility: courses.visibility });
      return { course: publishedCourse, version: publishedVersion };
    });

    if ('error' in result) {
      const messages: Record<Exclude<typeof result.error, undefined>, { status: number; message: string }> = {
        NO_EDITABLE_DRAFT: { status: 409, message: 'This course has no editable draft version.' },
        TOPICS_REQUIRED: { status: 400, message: 'Add at least one topic before publishing.' },
        LESSONS_REQUIRED: { status: 400, message: 'Add at least one lesson before publishing.' },
        LESSON_CONTENT_REQUIRED: { status: 400, message: 'Every lesson must contain valid content before publishing.' },
      };
      const errorCode = result.error as Exclude<typeof result.error, undefined>;
      response.status(messages[errorCode].status).json({ error: { code: errorCode, message: messages[errorCode].message } });
      return;
    }
    response.status(200).json({ data: result });
  } catch (error) { next(error); }
});

export { router as coursesRouter };
