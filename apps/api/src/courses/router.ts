import { Router, type RequestHandler } from 'express';
import { and, asc, desc, eq, inArray, isNull, max, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '@edusphere/database/client';
import { assessmentOptions, assessmentQuestions, assessmentVersions, assessments, courseMembers, courseVersions, courses, lessonContentTypeEnum, lessonPrerequisites, lessons, rubricCriteria, topics, users } from '@edusphere/database/schema';
import { createMediaUploadUrl } from '../media/storage.js';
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
    if (!title || (body.description !== undefined && body.description !== null && body.description !== '' && description === null)) {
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
    if (!title || (body.description !== undefined && body.description !== null && body.description !== '' && description === null)) {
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
      (body.summary !== undefined && body.summary !== null && body.summary !== '' && summary === null) ||
      (body.body !== undefined && body.body !== null && body.body !== '' && lessonBody === null) ||
      (body.contentUrl !== undefined && body.contentUrl !== null && body.contentUrl !== '' && contentUrl === null) ||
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


router.post('/:courseId/draft', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const created = await db.transaction(async (tx) => {
      const [course] = await tx.select({ id: courses.id }).from(courses)
        .where(and(eq(courses.id, courseId), isNull(courses.deletedAt))).for('update').limit(1);
      if (!course) return { error: 'COURSE_NOT_FOUND' as const };

      const [existingDraft] = await tx.select().from(courseVersions)
        .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
        .orderBy(desc(courseVersions.versionNumber)).limit(1);
      if (existingDraft) return { version: existingDraft, alreadyExists: true };

      const [source] = await tx.select().from(courseVersions)
        .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'published')))
        .orderBy(desc(courseVersions.versionNumber)).limit(1);
      if (!source) return { error: 'PUBLISHED_VERSION_REQUIRED' as const };

      const [latestNumber] = await tx.select({ value: max(courseVersions.versionNumber) })
        .from(courseVersions).where(eq(courseVersions.courseId, courseId));
      const [draft] = await tx.insert(courseVersions).values({
        courseId,
        versionNumber: (latestNumber.value ?? source.versionNumber) + 1,
        title: source.title,
        description: source.description,
        status: 'draft',
        createdBy: request.auth!.userId,
      }).returning();

      const lessonMap = new Map<string, string>();
      const sourceTopics = await tx.select().from(topics)
        .where(eq(topics.courseVersionId, source.id)).orderBy(asc(topics.position));

      for (const sourceTopic of sourceTopics) {
        const [newTopic] = await tx.insert(topics).values({
          courseVersionId: draft.id,
          title: sourceTopic.title,
          description: sourceTopic.description,
          position: sourceTopic.position,
        }).returning();

        const sourceLessons = await tx.select().from(lessons)
          .where(eq(lessons.topicId, sourceTopic.id)).orderBy(asc(lessons.position));
        for (const sourceLesson of sourceLessons) {
          const [newLesson] = await tx.insert(lessons).values({
            courseVersionId: draft.id,
            topicId: newTopic.id,
            title: sourceLesson.title,
            summary: sourceLesson.summary,
            contentType: sourceLesson.contentType,
            body: sourceLesson.body,
            contentUrl: sourceLesson.contentUrl,
            estimatedMinutes: sourceLesson.estimatedMinutes,
            position: sourceLesson.position,
            isPreview: sourceLesson.isPreview,
          }).returning();
          lessonMap.set(sourceLesson.id, newLesson.id);
        }
      }

      const prerequisites = await tx.select().from(lessonPrerequisites)
        .where(eq(lessonPrerequisites.courseVersionId, source.id));
      for (const prerequisite of prerequisites) {
        const lessonId = lessonMap.get(prerequisite.lessonId);
        const prerequisiteLessonId = lessonMap.get(prerequisite.prerequisiteLessonId);
        if (lessonId && prerequisiteLessonId) {
          await tx.insert(lessonPrerequisites).values({
            courseVersionId: draft.id,
            lessonId,
            prerequisiteLessonId,
          }).onConflictDoNothing();
        }
      }

      // Copy the latest assessment configuration with the course version. Attempts and
      // grades remain attached to the old version, while learners of the new version
      // receive the same assessment content and settings.
      const sourceAssessments = await tx.select().from(assessments)
        .where(eq(assessments.courseVersionId, source.id)).orderBy(asc(assessments.position));
      for (const sourceAssessment of sourceAssessments) {
        const [newAssessment] = await tx.insert(assessments).values({
          courseVersionId: draft.id,
          lessonId: sourceAssessment.lessonId ? lessonMap.get(sourceAssessment.lessonId) ?? null : null,
          kind: sourceAssessment.kind,
          title: sourceAssessment.title,
          instructions: sourceAssessment.instructions,
          position: sourceAssessment.position,
        }).returning();

        const [publishedAssessmentVersion] = await tx.select().from(assessmentVersions)
          .where(and(
            eq(assessmentVersions.assessmentId, sourceAssessment.id),
            eq(assessmentVersions.courseVersionId, source.id),
            eq(assessmentVersions.isPublished, true),
          )).orderBy(desc(assessmentVersions.versionNumber)).limit(1);
        const [latestAssessmentVersion] = publishedAssessmentVersion ? [publishedAssessmentVersion] : await tx.select().from(assessmentVersions)
          .where(and(
            eq(assessmentVersions.assessmentId, sourceAssessment.id),
            eq(assessmentVersions.courseVersionId, source.id),
          )).orderBy(desc(assessmentVersions.versionNumber)).limit(1);
        const sourceAssessmentVersion = publishedAssessmentVersion ?? latestAssessmentVersion;
        if (!sourceAssessmentVersion) continue;

        const [newAssessmentVersion] = await tx.insert(assessmentVersions).values({
          assessmentId: newAssessment.id,
          courseVersionId: draft.id,
          versionNumber: 1,
          attemptLimit: sourceAssessmentVersion.attemptLimit,
          passMark: sourceAssessmentVersion.passMark,
          timeLimitMinutes: sourceAssessmentVersion.timeLimitMinutes,
          requiredForCompletion: sourceAssessmentVersion.requiredForCompletion,
          // The copy belongs to a new editable course draft and is not learner-visible yet.
          isPublished: false,
          publishedAt: null,
        }).returning();

        const sourceQuestions = await tx.select().from(assessmentQuestions)
          .where(eq(assessmentQuestions.assessmentVersionId, sourceAssessmentVersion.id))
          .orderBy(asc(assessmentQuestions.position));
        for (const sourceQuestion of sourceQuestions) {
          const [newQuestion] = await tx.insert(assessmentQuestions).values({
            assessmentVersionId: newAssessmentVersion.id,
            questionType: sourceQuestion.questionType,
            prompt: sourceQuestion.prompt,
            points: sourceQuestion.points,
            position: sourceQuestion.position,
          }).returning();
          const sourceOptions = await tx.select().from(assessmentOptions)
            .where(eq(assessmentOptions.questionId, sourceQuestion.id))
            .orderBy(asc(assessmentOptions.position));
          if (sourceOptions.length) {
            await tx.insert(assessmentOptions).values(sourceOptions.map((option) => ({
              questionId: newQuestion.id,
              label: option.label,
              optionText: option.optionText,
              isCorrect: option.isCorrect,
              position: option.position,
            })));
          }
        }

        const sourceCriteria = await tx.select().from(rubricCriteria)
          .where(eq(rubricCriteria.assessmentVersionId, sourceAssessmentVersion.id))
          .orderBy(asc(rubricCriteria.position));
        if (sourceCriteria.length) {
          await tx.insert(rubricCriteria).values(sourceCriteria.map((criterion) => ({
            assessmentVersionId: newAssessmentVersion.id,
            name: criterion.name,
            description: criterion.description,
            maxPoints: criterion.maxPoints,
            position: criterion.position,
          })));
        }
      }

      await tx.update(courses).set({ updatedAt: new Date() }).where(eq(courses.id, courseId));
      return { version: draft, alreadyExists: false };
    });

    if ('error' in created) {
      response.status(created.error === 'COURSE_NOT_FOUND' ? 404 : 409).json({
        error: {
          code: created.error,
          message: created.error === 'COURSE_NOT_FOUND'
            ? 'Course not found.'
            : 'Publish the first course version before creating another editable version.',
        },
      });
      return;
    }
    response.status(created.alreadyExists ? 200 : 201).json({
      data: { version: created.version, alreadyExists: created.alreadyExists },
    });
  } catch (error) { next(error); }
});

router.patch('/:courseId', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const body = isRecord(request.body) ? request.body : {};
    const title = body.title === undefined ? undefined : requiredText(body.title, 220);
    const description = body.description === undefined ? undefined : optionalText(body.description, 10_000);
    if ((body.title !== undefined && !title) ||
      (body.description !== undefined && body.description !== null && body.description !== '' && description === null) ||
      (title === undefined && description === undefined)) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a valid course title or description to update.' } });
      return;
    }
    const [draft] = await db.select().from(courseVersions)
      .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
      .orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!draft) {
      response.status(409).json({ error: { code: 'NO_EDITABLE_DRAFT', message: 'Create an editable draft version before changing a published course.' } });
      return;
    }
    const [updated] = await db.update(courseVersions).set({
      ...(title !== undefined ? { title: title! } : {}),
      ...(description !== undefined ? { description } : {}),
      updatedAt: new Date(),
    }).where(and(eq(courseVersions.id, draft.id), eq(courseVersions.status, 'draft'))).returning();
    await db.update(courses).set({ updatedAt: new Date() }).where(eq(courses.id, courseId));
    response.status(200).json({ data: { version: updated } });
  } catch (error) { next(error); }
});

router.patch('/:courseId/topics/:topicId', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const topicId = request.params.topicId as string;
    const body = isRecord(request.body) ? request.body : {};
    const title = requiredText(body.title, 220);
    const description = optionalText(body.description, 10_000);
    if (!title || (body.description !== undefined && body.description !== null && body.description !== '' && description === null)) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a valid topic title and optional description.' } });
      return;
    }
    const [draft] = await db.select({ id: courseVersions.id }).from(courseVersions)
      .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
      .orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!draft) {
      response.status(409).json({ error: { code: 'NO_EDITABLE_DRAFT', message: 'This course has no editable draft version.' } });
      return;
    }
    const [updated] = await db.update(topics).set({
      title, description, updatedAt: new Date(),
    }).where(and(eq(topics.id, topicId), eq(topics.courseVersionId, draft.id))).returning();
    if (!updated) {
      response.status(404).json({ error: { code: 'TOPIC_NOT_FOUND', message: 'Topic not found in the current draft.' } });
      return;
    }
    response.status(200).json({ data: { topic: updated } });
  } catch (error) { next(error); }
});

router.patch('/:courseId/topics/:topicId/lessons/:lessonId', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const topicId = request.params.topicId as string;
    const lessonId = request.params.lessonId as string;
    const body = isRecord(request.body) ? request.body : {};
    const title = requiredText(body.title, 220);
    const summary = optionalText(body.summary, 10_000);
    const lessonBody = optionalText(body.body, 100_000);
    const contentUrl = optionalText(body.contentUrl, 2_000);
    const contentType = body.contentType;
    const estimatedMinutes = body.estimatedMinutes === undefined || body.estimatedMinutes === null || body.estimatedMinutes === ''
      ? null : Number(body.estimatedMinutes);
    if (!title || !allowedLessonTypes.has(String(contentType)) ||
      (body.summary !== undefined && body.summary !== null && body.summary !== '' && summary === null) ||
      (body.body !== undefined && body.body !== null && body.body !== '' && lessonBody === null) ||
      (body.contentUrl !== undefined && body.contentUrl !== null && body.contentUrl !== '' && contentUrl === null) ||
      (estimatedMinutes !== null && (!Number.isInteger(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 1440)) ||
      (contentType === 'text' && !lessonBody) || (contentType !== 'text' && !contentUrl)) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a title, valid content type and lesson content; duration must be 1–1,440 minutes.' } });
      return;
    }
    if (contentUrl) {
      try {
        const parsedUrl = new URL(contentUrl);
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('Unsupported content URL.');
      } catch {
        response.status(400).json({ error: { code: 'INVALID_CONTENT_URL', message: 'Lesson content URL must use HTTP or HTTPS.' } });
        return;
      }
    }
    const [draft] = await db.select({ id: courseVersions.id }).from(courseVersions)
      .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
      .orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!draft) {
      response.status(409).json({ error: { code: 'NO_EDITABLE_DRAFT', message: 'This course has no editable draft version.' } });
      return;
    }
    const [updated] = await db.update(lessons).set({
      title, summary, body: lessonBody, contentType: contentType as typeof lessonContentTypeEnum.enumValues[number],
      contentUrl, estimatedMinutes, updatedAt: new Date(),
    }).where(and(
      eq(lessons.id, lessonId),
      eq(lessons.topicId, topicId),
      eq(lessons.courseVersionId, draft.id),
    )).returning();
    if (!updated) {
      response.status(404).json({ error: { code: 'LESSON_NOT_FOUND', message: 'Lesson not found in the current draft topic.' } });
      return;
    }
    await db.update(courses).set({ updatedAt: new Date() }).where(eq(courses.id, courseId));
    response.status(200).json({ data: { lesson: updated } });
  } catch (error) { next(error); }
});

router.post('/:courseId/media/upload-url', requireAuthenticatedUser, requireCourseManager(), requireTrustedOrigin, async (request, response) => {
  const courseId = request.params.courseId as string;
  const body = isRecord(request.body) ? request.body : {};
  const fileName = requiredText(body.fileName, 300);
  const contentType = requiredText(body.contentType, 120);
  const sizeBytes = Number(body.sizeBytes);
  if (!fileName || !contentType || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
    response.status(400).json({ error: { code: 'INVALID_UPLOAD', message: 'Provide a file name, supported content type, and positive file size.' } });
    return;
  }
  const [draft] = await db.select({ id: courseVersions.id }).from(courseVersions)
    .where(and(eq(courseVersions.courseId, courseId), eq(courseVersions.status, 'draft')))
    .orderBy(desc(courseVersions.versionNumber)).limit(1);
  if (!draft) {
    response.status(409).json({ error: { code: 'NO_EDITABLE_DRAFT', message: 'Create an editable draft before uploading course content.' } });
    return;
  }
  try {
    const upload = createMediaUploadUrl({ courseId, fileName, contentType, sizeBytes });
    response.status(201).json({ data: upload });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'MEDIA_UPLOAD_FAILED';
    const messages: Record<string, { status: number; message: string }> = {
      MEDIA_STORAGE_NOT_CONFIGURED: { status: 503, message: 'Course media storage is not configured. Add the S3-compatible storage settings to the API environment.' },
      UNSUPPORTED_MEDIA_TYPE: { status: 415, message: 'Only PDF, MP4, WebM, and QuickTime video files are supported.' },
      PDF_TOO_LARGE: { status: 413, message: 'PDF files must be 50 MB or smaller.' },
      VIDEO_TOO_LARGE: { status: 413, message: 'Video files must be 500 MB or smaller.' },
    };
    const result = messages[code] ?? { status: 500, message: 'Could not prepare the media upload.' };
    response.status(result.status).json({ error: { code, message: result.message } });
  }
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

      const assessmentRows = await tx.select({ id: assessments.id }).from(assessments)
        .where(eq(assessments.courseVersionId, version.id));
      if (assessmentRows.length > 0) {
        const publishedAssessments = await tx.select({
          assessmentId: assessmentVersions.assessmentId,
        }).from(assessmentVersions).where(and(
          eq(assessmentVersions.courseVersionId, version.id),
          eq(assessmentVersions.isPublished, true),
          inArray(assessmentVersions.assessmentId, assessmentRows.map((item) => item.id)),
        ));
        const publishedAssessmentIds = new Set(publishedAssessments.map((item) => item.assessmentId));
        if (assessmentRows.some((item) => !publishedAssessmentIds.has(item.id))) {
          return { error: 'ASSESSMENTS_NOT_PUBLISHED' as const };
        }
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
        ASSESSMENTS_NOT_PUBLISHED: { status: 409, message: 'Publish every quiz and assignment draft before publishing this course version.' },
      };
      const errorCode = result.error as Exclude<typeof result.error, undefined>;
      response.status(messages[errorCode].status).json({ error: { code: errorCode, message: messages[errorCode].message } });
      return;
    }
    response.status(200).json({ data: result });
  } catch (error) { next(error); }
});

export { router as coursesRouter };
