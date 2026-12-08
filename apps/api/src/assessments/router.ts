import { Router, type RequestHandler } from 'express';
import {
  and, asc, count, desc, eq, inArray, isNull,
} from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import {
  assessmentAttempts, assessmentOptions, assessmentQuestions, assessmentVersions,
  assessments, assignmentSubmissions, attemptAnswers, courseMembers, courseVersions, courses,
  enrollments, gradeRecords, gradeRubricScores, lessons, rubricCriteria, users,
} from '@edusphere/database/schema';
import {
  requireAnyRole, requireAuthenticatedUser, requireCourseAssessor, requireCourseManager,
} from '../auth/authorization.js';
import { synchronizeEnrollmentCompletion } from '../learning/completion.js';

const router = Router();
const configuredOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;

router.use((_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function requiredText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const parsed = value.trim();
  return parsed.length > 0 && parsed.length <= maxLength ? parsed : null;
}
function optionalText(value: unknown, maxLength: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return null;
  const parsed = value.trim();
  return parsed.length <= maxLength ? parsed || null : null;
}

const requireTrustedOrigin: RequestHandler = (request, response, next) => {
  const origin = request.get('origin');
  if (!origin || origin !== configuredOrigin) {
    response.status(403).json({
      error: { code: 'UNTRUSTED_ORIGIN', message: 'This request did not originate from the configured EduSphere web application.' },
    });
    return;
  }
  next();
};

const requireLearner = [requireAuthenticatedUser, requireAnyRole('learner')];
const requireCourseAuthor = [requireAuthenticatedUser, requireAnyRole('instructor', 'course_author', 'administrator')];

router.post('/courses/:courseId', ...requireCourseAuthor, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const body = isRecord(request.body) ? request.body : {};
    const kind = body.kind;
    const title = requiredText(body.title, 220);
    const instructions = optionalText(body.instructions, 20_000);
    const lessonId = body.lessonId === undefined || body.lessonId === null || body.lessonId === ''
      ? null : requiredText(body.lessonId, 64);
    const attemptLimit = body.attemptLimit === undefined ? 1 : Number(body.attemptLimit);
    const passMark = body.passMark === undefined ? 60 : Number(body.passMark);
    const timeLimitMinutes = body.timeLimitMinutes === undefined || body.timeLimitMinutes === null || body.timeLimitMinutes === ''
      ? null : Number(body.timeLimitMinutes);
    const requiredForCompletion = body.requiredForCompletion === undefined ? false : body.requiredForCompletion;
    if ((kind !== 'quiz' && kind !== 'assignment') || !title ||
      (body.instructions !== undefined && instructions === null) ||
      (body.lessonId !== undefined && body.lessonId !== null && body.lessonId !== '' && !lessonId) ||
      !Number.isInteger(attemptLimit) || attemptLimit < 1 || attemptLimit > 20 ||
      !Number.isFinite(passMark) || passMark < 0 || passMark > 100 ||
      typeof requiredForCompletion !== 'boolean' ||
      (timeLimitMinutes !== null && (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 600))) {
      response.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Provide a title, quiz or assignment kind, 1–20 attempts, pass mark from 0–100, and an optional time limit from 1–600 minutes.' },
      });
      return;
    }

    const [courseVersion] = await db.select({ id: courseVersions.id })
      .from(courseVersions).where(and(
        eq(courseVersions.courseId, courseId),
        eq(courseVersions.status, 'published'),
      )).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!courseVersion) {
      response.status(409).json({ error: { code: 'PUBLISHED_COURSE_VERSION_REQUIRED', message: 'Publish the course before adding an assessment.' } });
      return;
    }

    if (lessonId) {
      const [matchingLesson] = await db.select({ id: lessons.id })
        .from(lessons)
        .where(and(
          eq(lessons.id, lessonId),
          eq(lessons.courseVersionId, courseVersion.id),
        )).limit(1);
      if (!matchingLesson) {
        response.status(400).json({ error: { code: 'LESSON_NOT_IN_COURSE_VERSION', message: 'The selected lesson does not belong to the currently published course version.' } });
        return;
      }
    }

    const questionInput = body.questions === undefined ? [] : body.questions;
    const rubricInput = body.rubricCriteria === undefined ? [] : body.rubricCriteria;
    if (!Array.isArray(questionInput) || !Array.isArray(rubricInput)) {
      response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Questions and rubric criteria must be arrays.' } });
      return;
    }

    if (kind === 'quiz') {
      if (questionInput.length < 1 || questionInput.length > 100 || rubricInput.length > 0) {
        response.status(400).json({ error: { code: 'QUIZ_QUESTIONS_REQUIRED', message: 'A quiz needs 1–100 choice questions and cannot include assignment rubric criteria.' } });
        return;
      }
      for (const question of questionInput) {
        if (!isRecord(question)) {
          response.status(400).json({ error: { code: 'INVALID_QUESTION', message: 'Each quiz question must be an object.' } });
          return;
        }
        const type = question.questionType;
        const prompt = requiredText(question.prompt, 10_000);
        const points = Number(question.points);
        if ((type !== 'single_choice' && type !== 'multiple_choice') || !prompt ||
          !Number.isFinite(points) || points <= 0 || points > 100_000 ||
          !Array.isArray(question.options) || question.options.length < 2 || question.options.length > 12) {
          response.status(400).json({ error: { code: 'INVALID_QUESTION', message: 'Each question needs a prompt, positive points, and 2–12 options.' } });
          return;
        }
        let correctCount = 0;
        for (const option of question.options) {
          if (!isRecord(option) || !requiredText(option.text, 2_000) || typeof option.isCorrect !== 'boolean') {
            response.status(400).json({ error: { code: 'INVALID_OPTION', message: 'Each option needs text and a boolean isCorrect value.' } });
            return;
          }
          if (option.isCorrect) correctCount += 1;
        }
        if ((type === 'single_choice' && correctCount !== 1) || (type === 'multiple_choice' && correctCount < 1)) {
          response.status(400).json({ error: { code: 'INVALID_CORRECT_OPTIONS', message: 'Single-choice questions need exactly one correct option; multiple-choice questions need at least one.' } });
          return;
        }
      }
    } else {
      if (questionInput.length > 0 || rubricInput.length < 1 || rubricInput.length > 30) {
        response.status(400).json({ error: { code: 'ASSIGNMENT_RUBRIC_REQUIRED', message: 'An assignment needs 1–30 rubric criteria and does not accept quiz questions.' } });
        return;
      }
      for (const criterion of rubricInput) {
        if (!isRecord(criterion) || !requiredText(criterion.name, 180) ||
          !Number.isFinite(Number(criterion.maxPoints)) || Number(criterion.maxPoints) <= 0 ||
          Number(criterion.maxPoints) > 100_000 ||
          (criterion.description !== undefined && optionalText(criterion.description, 4_000) === null && criterion.description !== '')) {
          response.status(400).json({ error: { code: 'INVALID_RUBRIC_CRITERION', message: 'Each rubric criterion needs a name and positive maximum points.' } });
          return;
        }
      }
    }

    const created = await db.transaction(async (tx) => {
      const [assessment] = await tx.insert(assessments).values({
        courseVersionId: courseVersion.id,
        lessonId: lessonId as string | null,
        kind,
        title,
        instructions,
        position: 1,
      }).returning();

      const [version] = await tx.insert(assessmentVersions).values({
        assessmentId: assessment.id,
        courseVersionId: courseVersion.id,
        versionNumber: 1,
        attemptLimit,
        passMark: passMark.toFixed(2),
        timeLimitMinutes,
        requiredForCompletion,
        isPublished: true,
        publishedAt: new Date(),
      }).returning();

      if (kind === 'quiz') {
        for (let questionIndex = 0; questionIndex < questionInput.length; questionIndex += 1) {
          const question = questionInput[questionIndex] as Record<string, unknown>;
          const [createdQuestion] = await tx.insert(assessmentQuestions).values({
            assessmentVersionId: version.id,
            questionType: question.questionType as 'single_choice' | 'multiple_choice',
            prompt: String(question.prompt).trim(),
            points: Number(question.points).toFixed(2),
            position: questionIndex + 1,
          }).returning();

          const options = (question.options as Record<string, unknown>[]).map((option, optionIndex) => ({
            questionId: createdQuestion.id,
            label: String.fromCharCode(65 + optionIndex),
            optionText: String(option.text).trim(),
            isCorrect: option.isCorrect === true,
            position: optionIndex + 1,
          }));
          await tx.insert(assessmentOptions).values(options);
        }
      } else {
        const criteria = (rubricInput as Record<string, unknown>[]).map((criterion, index) => ({
          assessmentVersionId: version.id,
          name: String(criterion.name).trim(),
          description: optionalText(criterion.description, 4_000),
          maxPoints: Number(criterion.maxPoints).toFixed(2),
          position: index + 1,
        }));
        await tx.insert(rubricCriteria).values(criteria);
      }

      return { assessment, version };
    });

    response.status(201).json({ data: created });
  } catch (error) {
    next(error);
  }
});

router.get('/assessor/courses', requireAuthenticatedUser, requireAnyRole('assessor', 'administrator'), async (request, response, next) => {
  try {
    const courseIds = request.auth!.roles.includes('administrator')
      ? (await db.select({ id: courses.id }).from(courses).where(isNull(courses.deletedAt))).map((row) => row.id)
      : (await db.select({ courseId: courseMembers.courseId }).from(courseMembers).where(and(
        eq(courseMembers.userId, request.auth!.userId),
        eq(courseMembers.role, 'assessor'),
      ))).map((row) => row.courseId);
    if (courseIds.length === 0) {
      response.status(200).json({ data: { courses: [] } });
      return;
    }
    const rows = await db.select({
      id: courses.id,
      slug: courses.slug,
      visibility: courses.visibility,
      title: courseVersions.title,
      versionNumber: courseVersions.versionNumber,
    }).from(courses)
      .innerJoin(courseVersions, eq(courseVersions.courseId, courses.id))
      .where(and(
        inArray(courses.id, courseIds),
        eq(courseVersions.status, 'published'),
        isNull(courses.deletedAt),
      ))
      .orderBy(desc(courseVersions.versionNumber));
    const latest = new Map<string, typeof rows[number]>();
    for (const row of rows) if (!latest.has(row.id)) latest.set(row.id, row);
    response.status(200).json({ data: { courses: [...latest.values()] } });
  } catch (error) {
    next(error);
  }
});

router.post('/courses/:courseId/:assessmentId/versions', ...requireCourseAuthor, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const assessmentId = request.params.assessmentId as string;
    const body = isRecord(request.body) ? request.body : {};
    const attemptLimit = body.attemptLimit === undefined ? undefined : Number(body.attemptLimit);
    const passMark = body.passMark === undefined ? undefined : Number(body.passMark);
    const timeLimitMinutes = body.timeLimitMinutes === undefined || body.timeLimitMinutes === null || body.timeLimitMinutes === ''
      ? null : Number(body.timeLimitMinutes);
    const requiredForCompletion = body.requiredForCompletion;
    if ((attemptLimit !== undefined && (!Number.isInteger(attemptLimit) || attemptLimit < 1 || attemptLimit > 20)) ||
      (passMark !== undefined && (!Number.isFinite(passMark) || passMark < 0 || passMark > 100)) ||
      (body.timeLimitMinutes !== undefined && timeLimitMinutes !== null &&
        (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 600)) ||
      (requiredForCompletion !== undefined && typeof requiredForCompletion !== 'boolean')) {
      response.status(400).json({ error: { code: 'INVALID_ASSESSMENT_VERSION', message: 'Attempt limit must be 1–20, pass mark 0–100, time limit 1–600 minutes, and requiredForCompletion must be a boolean.' } });
      return;
    }

    const [publishedCourseVersion] = await db.select({ id: courseVersions.id })
      .from(courseVersions).where(and(
        eq(courseVersions.courseId, courseId),
        eq(courseVersions.status, 'published'),
      )).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!publishedCourseVersion) {
      response.status(409).json({ error: { code: 'PUBLISHED_COURSE_VERSION_REQUIRED', message: 'Publish the course before revising an assessment.' } });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [assessment] = await tx.select().from(assessments)
        .where(and(
          eq(assessments.id, assessmentId),
          eq(assessments.courseVersionId, publishedCourseVersion.id),
        )).for('update').limit(1);
      if (!assessment) return { error: 'ASSESSMENT_NOT_FOUND' as const };

      const [latest] = await tx.select().from(assessmentVersions)
        .where(eq(assessmentVersions.assessmentId, assessment.id))
        .orderBy(desc(assessmentVersions.versionNumber))
        .for('update')
        .limit(1);
      if (!latest || !latest.isPublished) return { error: 'DRAFT_ALREADY_EXISTS' as const };

      const [version] = await tx.insert(assessmentVersions).values({
        assessmentId: assessment.id,
        courseVersionId: assessment.courseVersionId,
        versionNumber: latest.versionNumber + 1,
        attemptLimit: attemptLimit ?? latest.attemptLimit,
        passMark: (passMark ?? Number(latest.passMark)).toFixed(2),
        timeLimitMinutes: body.timeLimitMinutes === undefined ? latest.timeLimitMinutes : timeLimitMinutes,
        requiredForCompletion: requiredForCompletion ?? latest.requiredForCompletion,
        isPublished: false,
        publishedAt: null,
      }).returning();

      const previousQuestions = await tx.select().from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentVersionId, latest.id))
        .orderBy(asc(assessmentQuestions.position));
      for (const question of previousQuestions) {
        const [copiedQuestion] = await tx.insert(assessmentQuestions).values({
          assessmentVersionId: version.id,
          questionType: question.questionType,
          prompt: question.prompt,
          points: question.points,
          position: question.position,
        }).returning();
        const previousOptions = await tx.select().from(assessmentOptions)
          .where(eq(assessmentOptions.questionId, question.id))
          .orderBy(asc(assessmentOptions.position));
        if (previousOptions.length > 0) {
          await tx.insert(assessmentOptions).values(previousOptions.map((option) => ({
            questionId: copiedQuestion.id,
            label: option.label,
            optionText: option.optionText,
            isCorrect: option.isCorrect,
            position: option.position,
          })));
        }
      }

      const previousRubric = await tx.select().from(rubricCriteria)
        .where(eq(rubricCriteria.assessmentVersionId, latest.id))
        .orderBy(asc(rubricCriteria.position));
      if (previousRubric.length > 0) {
        await tx.insert(rubricCriteria).values(previousRubric.map((criterion) => ({
          assessmentVersionId: version.id,
          name: criterion.name,
          description: criterion.description,
          maxPoints: criterion.maxPoints,
          position: criterion.position,
        })));
      }
      return { assessment, previousVersion: latest, version };
    });

    if ('error' in result) {
      const notFound = result.error === 'ASSESSMENT_NOT_FOUND';
      response.status(notFound ? 404 : 409).json({
        error: { code: result.error, message: notFound
          ? 'This assessment does not belong to the current published course version.'
          : 'An unpublished draft already exists. Edit or publish it before creating another version.' },
      });
      return;
    }
    response.status(201).json({
      data: {
        assessment: { id: result.assessment.id, title: result.assessment.title, kind: result.assessment.kind },
        previousVersionNumber: result.previousVersion.versionNumber,
        version: result.version,
        copiedContent: true,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/courses/:courseId/:assessmentId/versions/:versionId', ...requireCourseAuthor, requireCourseManager(), async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const assessmentId = request.params.assessmentId as string;
    const versionId = request.params.versionId as string;
    const [courseVersion] = await db.select({ id: courseVersions.id })
      .from(courseVersions).where(and(
        eq(courseVersions.courseId, courseId),
        eq(courseVersions.status, 'published'),
      )).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!courseVersion) {
      response.status(404).json({ error: { code: 'ASSESSMENT_NOT_FOUND', message: 'Assessment not found in this course.' } });
      return;
    }
    const [assessment] = await db.select().from(assessments).where(and(
      eq(assessments.id, assessmentId),
      eq(assessments.courseVersionId, courseVersion.id),
    )).limit(1);
    const [version] = await db.select().from(assessmentVersions).where(and(
      eq(assessmentVersions.id, versionId),
      eq(assessmentVersions.assessmentId, assessmentId),
      eq(assessmentVersions.courseVersionId, courseVersion.id),
    )).limit(1);
    if (!assessment || !version) {
      response.status(404).json({ error: { code: 'ASSESSMENT_VERSION_NOT_FOUND', message: 'Assessment version not found.' } });
      return;
    }
    const questions = assessment.kind === 'quiz'
      ? await db.select().from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentVersionId, version.id))
        .orderBy(asc(assessmentQuestions.position))
      : [];
    const questionIds = questions.map((question) => question.id);
    const optionRows = questionIds.length === 0 ? [] : await db.select().from(assessmentOptions)
      .where(inArray(assessmentOptions.questionId, questionIds))
      .orderBy(asc(assessmentOptions.position));
    const rubricCriteriaRows = assessment.kind === 'assignment'
      ? await db.select().from(rubricCriteria)
        .where(eq(rubricCriteria.assessmentVersionId, version.id))
        .orderBy(asc(rubricCriteria.position))
      : [];
    response.status(200).json({
      data: {
        assessment: { id: assessment.id, title: assessment.title, kind: assessment.kind, instructions: assessment.instructions },
        version,
        questions: questions.map((question) => ({
          id: question.id,
          questionType: question.questionType,
          prompt: question.prompt,
          points: question.points,
          position: question.position,
          options: optionRows.filter((option) => option.questionId === question.id).map((option) => ({
            id: option.id,
            label: option.label,
            text: option.optionText,
            isCorrect: option.isCorrect,
            position: option.position,
          })),
        })),
        rubricCriteria: rubricCriteriaRows.map((criterion) => ({
          id: criterion.id,
          name: criterion.name,
          description: criterion.description,
          maxPoints: criterion.maxPoints,
          position: criterion.position,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.put('/courses/:courseId/:assessmentId/versions/:versionId', ...requireCourseAuthor, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const assessmentId = request.params.assessmentId as string;
    const versionId = request.params.versionId as string;
    const body = isRecord(request.body) ? request.body : {};
    const attemptLimit = Number(body.attemptLimit);
    const passMark = Number(body.passMark);
    const timeLimitMinutes = body.timeLimitMinutes === null || body.timeLimitMinutes === ''
      ? null : Number(body.timeLimitMinutes);
    const requiredForCompletion = body.requiredForCompletion;
    const questionInput = body.questions;
    const rubricInput = body.rubricCriteria;
    if (!Number.isInteger(attemptLimit) || attemptLimit < 1 || attemptLimit > 20 ||
      !Number.isFinite(passMark) || passMark < 0 || passMark > 100 ||
      (timeLimitMinutes !== null && (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > 600)) ||
      typeof requiredForCompletion !== 'boolean' ||
      !Array.isArray(questionInput) || !Array.isArray(rubricInput)) {
      response.status(400).json({ error: { code: 'INVALID_ASSESSMENT_DRAFT', message: 'Provide valid assessment rules and question/rubric arrays.' } });
      return;
    }

    const [courseVersion] = await db.select({ id: courseVersions.id })
      .from(courseVersions).where(and(
        eq(courseVersions.courseId, courseId),
        eq(courseVersions.status, 'published'),
      )).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!courseVersion) {
      response.status(404).json({ error: { code: 'ASSESSMENT_NOT_FOUND', message: 'Assessment not found in this course.' } });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [assessment] = await tx.select().from(assessments).where(and(
        eq(assessments.id, assessmentId),
        eq(assessments.courseVersionId, courseVersion.id),
      )).limit(1);
      if (!assessment) return { error: 'ASSESSMENT_NOT_FOUND' as const };
      const [version] = await tx.select().from(assessmentVersions).where(and(
        eq(assessmentVersions.id, versionId),
        eq(assessmentVersions.assessmentId, assessmentId),
        eq(assessmentVersions.courseVersionId, courseVersion.id),
      )).for('update').limit(1);
      if (!version) return { error: 'ASSESSMENT_VERSION_NOT_FOUND' as const };
      if (version.isPublished) return { error: 'VERSION_ALREADY_PUBLISHED' as const };
      const [attemptCount] = await tx.select({ value: count() }).from(assessmentAttempts)
        .where(eq(assessmentAttempts.assessmentVersionId, version.id));
      if (attemptCount.value > 0) return { error: 'DRAFT_HAS_ATTEMPTS' as const };

      if (assessment.kind === 'quiz') {
        if (questionInput.length < 1 || questionInput.length > 100 || rubricInput.length > 0) {
          return { error: 'INVALID_QUIZ_CONTENT' as const };
        }
        for (const question of questionInput) {
          if (!isRecord(question) ||
            (question.questionType !== 'single_choice' && question.questionType !== 'multiple_choice') ||
            !requiredText(question.prompt, 10_000) ||
            !Number.isFinite(Number(question.points)) || Number(question.points) <= 0 || Number(question.points) > 100_000 ||
            !Array.isArray(question.options) || question.options.length < 2 || question.options.length > 12) {
            return { error: 'INVALID_QUIZ_CONTENT' as const };
          }
          let correctCount = 0;
          for (const option of question.options) {
            if (!isRecord(option) || !requiredText(option.text, 2_000) || typeof option.isCorrect !== 'boolean') {
              return { error: 'INVALID_QUIZ_CONTENT' as const };
            }
            if (option.isCorrect) correctCount += 1;
          }
          if ((question.questionType === 'single_choice' && correctCount !== 1) ||
            (question.questionType === 'multiple_choice' && correctCount < 1)) {
            return { error: 'INVALID_QUIZ_CONTENT' as const };
          }
        }
      } else if (questionInput.length > 0 || rubricInput.length < 1 || rubricInput.length > 30) {
        return { error: 'INVALID_ASSIGNMENT_CONTENT' as const };
      } else {
        for (const criterion of rubricInput) {
          if (!isRecord(criterion) || !requiredText(criterion.name, 180) ||
            !Number.isFinite(Number(criterion.maxPoints)) || Number(criterion.maxPoints) <= 0 ||
            Number(criterion.maxPoints) > 100_000 ||
            (criterion.description !== undefined && criterion.description !== null &&
              optionalText(criterion.description, 4_000) === null && criterion.description !== '')) {
            return { error: 'INVALID_ASSIGNMENT_CONTENT' as const };
          }
        }
      }

      await tx.delete(assessmentQuestions).where(eq(assessmentQuestions.assessmentVersionId, version.id));
      await tx.delete(rubricCriteria).where(eq(rubricCriteria.assessmentVersionId, version.id));
      if (assessment.kind === 'quiz') {
        for (let questionIndex = 0; questionIndex < questionInput.length; questionIndex += 1) {
          const question = questionInput[questionIndex] as Record<string, unknown>;
          const [createdQuestion] = await tx.insert(assessmentQuestions).values({
            assessmentVersionId: version.id,
            questionType: question.questionType as 'single_choice' | 'multiple_choice',
            prompt: String(question.prompt).trim(),
            points: Number(question.points).toFixed(2),
            position: questionIndex + 1,
          }).returning();
          await tx.insert(assessmentOptions).values((question.options as Record<string, unknown>[]).map((option, optionIndex) => ({
            questionId: createdQuestion.id,
            label: String.fromCharCode(65 + optionIndex),
            optionText: String(option.text).trim(),
            isCorrect: option.isCorrect === true,
            position: optionIndex + 1,
          })));
        }
      } else {
        await tx.insert(rubricCriteria).values((rubricInput as Record<string, unknown>[]).map((criterion, index) => ({
          assessmentVersionId: version.id,
          name: String(criterion.name).trim(),
          description: optionalText(criterion.description, 4_000),
          maxPoints: Number(criterion.maxPoints).toFixed(2),
          position: index + 1,
        })));
      }
      const [updatedVersion] = await tx.update(assessmentVersions).set({
        attemptLimit,
        passMark: passMark.toFixed(2),
        timeLimitMinutes,
        requiredForCompletion,
      }).where(eq(assessmentVersions.id, version.id)).returning();
      return { version: updatedVersion };
    });

    if ('error' in result) {
      const status = result.error === 'ASSESSMENT_NOT_FOUND' || result.error === 'ASSESSMENT_VERSION_NOT_FOUND' ? 404
        : result.error === 'VERSION_ALREADY_PUBLISHED' || result.error === 'DRAFT_HAS_ATTEMPTS' ? 409 : 400;
      const messages: Record<string, string> = {
        ASSESSMENT_NOT_FOUND: 'Assessment not found in this course.',
        ASSESSMENT_VERSION_NOT_FOUND: 'Assessment version not found.',
        VERSION_ALREADY_PUBLISHED: 'Published assessment versions are immutable.',
        DRAFT_HAS_ATTEMPTS: 'A draft with learner attempts can no longer be edited.',
        INVALID_QUIZ_CONTENT: 'A quiz draft needs 1–100 valid choice questions, each with 2–12 options and the correct number of answers.',
        INVALID_ASSIGNMENT_CONTENT: 'An assignment draft needs 1–30 valid rubric criteria and no quiz questions.',
      };
      const errorCode = result.error ?? 'INVALID_QUIZ_CONTENT';
      response.status(status).json({ error: { code: errorCode, message: messages[errorCode] } });
      return;
    }
    response.status(200).json({ data: { version: result.version, saved: true } });
  } catch (error) {
    next(error);
  }
});

router.post('/courses/:courseId/:assessmentId/versions/:versionId/publish', ...requireCourseAuthor, requireCourseManager(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const assessmentId = request.params.assessmentId as string;
    const versionId = request.params.versionId as string;
    const [courseVersion] = await db.select({ id: courseVersions.id })
      .from(courseVersions).where(and(
        eq(courseVersions.courseId, courseId),
        eq(courseVersions.status, 'published'),
      )).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!courseVersion) {
      response.status(404).json({ error: { code: 'ASSESSMENT_NOT_FOUND', message: 'Assessment not found in this course.' } });
      return;
    }
    const result = await db.transaction(async (tx) => {
      const [assessment] = await tx.select().from(assessments).where(and(
        eq(assessments.id, assessmentId),
        eq(assessments.courseVersionId, courseVersion.id),
      )).limit(1);
      if (!assessment) return { error: 'ASSESSMENT_NOT_FOUND' as const };
      const [version] = await tx.select().from(assessmentVersions).where(and(
        eq(assessmentVersions.id, versionId),
        eq(assessmentVersions.assessmentId, assessmentId),
        eq(assessmentVersions.courseVersionId, courseVersion.id),
      )).for('update').limit(1);
      if (!version) return { error: 'ASSESSMENT_VERSION_NOT_FOUND' as const };
      if (version.isPublished) return { version, alreadyPublished: true };
      const [latest] = await tx.select().from(assessmentVersions)
        .where(eq(assessmentVersions.assessmentId, assessmentId))
        .orderBy(desc(assessmentVersions.versionNumber))
        .for('update').limit(1);
      if (!latest || latest.id !== version.id) return { error: 'DRAFT_NOT_LATEST' as const };
      const [contentCount] = assessment.kind === 'quiz'
        ? await tx.select({ value: count() }).from(assessmentQuestions)
          .where(eq(assessmentQuestions.assessmentVersionId, version.id))
        : await tx.select({ value: count() }).from(rubricCriteria)
          .where(eq(rubricCriteria.assessmentVersionId, version.id));
      if (contentCount.value < 1) return { error: 'DRAFT_CONTENT_REQUIRED' as const };
      const [published] = await tx.update(assessmentVersions).set({
        isPublished: true,
        publishedAt: new Date(),
      }).where(eq(assessmentVersions.id, version.id)).returning();
      return { version: published, alreadyPublished: false };
    });
    if ('error' in result) {
      const notFound = result.error === 'ASSESSMENT_NOT_FOUND' || result.error === 'ASSESSMENT_VERSION_NOT_FOUND';
      response.status(notFound ? 404 : 409).json({
        error: { code: result.error, message: result.error === 'DRAFT_NOT_LATEST'
          ? 'Only the latest draft can be published.'
          : result.error === 'DRAFT_CONTENT_REQUIRED'
            ? 'Add valid assessment content before publishing.'
            : 'Assessment version not found.' },
      });
      return;
    }
    response.status(result.alreadyPublished ? 200 : 200).json({
      data: { version: result.version, alreadyPublished: result.alreadyPublished },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/courses/:courseId', ...requireCourseAuthor, requireCourseManager(), async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const [courseVersion] = await db.select({ id: courseVersions.id })
      .from(courseVersions).where(and(
        eq(courseVersions.courseId, courseId),
        eq(courseVersions.status, 'published'),
      )).orderBy(desc(courseVersions.versionNumber)).limit(1);
    if (!courseVersion) {
      response.status(200).json({ data: { assessments: [] } });
      return;
    }

    const rows = await db.select({
      id: assessments.id,
      kind: assessments.kind,
      title: assessments.title,
      instructions: assessments.instructions,
      lessonId: assessments.lessonId,
      assessmentVersionId: assessmentVersions.id,
      versionNumber: assessmentVersions.versionNumber,
      attemptLimit: assessmentVersions.attemptLimit,
      passMark: assessmentVersions.passMark,
      timeLimitMinutes: assessmentVersions.timeLimitMinutes,
      requiredForCompletion: assessmentVersions.requiredForCompletion,
      isPublished: assessmentVersions.isPublished,
    }).from(assessments)
      .innerJoin(assessmentVersions, eq(assessmentVersions.assessmentId, assessments.id))
      .where(eq(assessments.courseVersionId, courseVersion.id))
      .orderBy(asc(assessments.position), desc(assessmentVersions.versionNumber));

    const grouped = new Map<string, {
      published?: typeof rows[number];
      draft?: typeof rows[number];
    }>();
    for (const row of rows) {
      const group = grouped.get(row.id) ?? {};
      if (row.isPublished && !group.published) group.published = row;
      if (!row.isPublished && !group.draft) group.draft = row;
      grouped.set(row.id, group);
    }
    const assessmentsForManager = [...grouped.entries()]
      .filter((entry): entry is [string, { published: typeof rows[number]; draft?: typeof rows[number] }] => Boolean(entry[1].published))
      .map(([, group]) => ({
        ...group.published,
        draftVersion: group.draft ? {
          id: group.draft.assessmentVersionId,
          versionNumber: group.draft.versionNumber,
          attemptLimit: group.draft.attemptLimit,
          passMark: group.draft.passMark,
          timeLimitMinutes: group.draft.timeLimitMinutes,
          requiredForCompletion: group.draft.requiredForCompletion,
        } : null,
      }));
    response.status(200).json({ data: { assessments: assessmentsForManager } });
  } catch (error) {
    next(error);
  }
});

router.get('/enrollments/:enrollmentId', ...requireLearner, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const [enrollment] = await db.select().from(enrollments).where(and(
      eq(enrollments.id, enrollmentId),
      eq(enrollments.userId, request.auth!.userId),
      inArray(enrollments.status, ['active', 'completed']),
    )).limit(1);
    if (!enrollment) {
      response.status(404).json({ error: { code: 'ENROLLMENT_NOT_FOUND', message: 'An active enrollment for this course was not found.' } });
      return;
    }

    const rows = await db.select({
      id: assessments.id,
      title: assessments.title,
      instructions: assessments.instructions,
      kind: assessments.kind,
      assessmentId: assessments.id,
      assessmentVersionId: assessmentVersions.id,
      versionNumber: assessmentVersions.versionNumber,
      attemptLimit: assessmentVersions.attemptLimit,
      passMark: assessmentVersions.passMark,
      timeLimitMinutes: assessmentVersions.timeLimitMinutes,
      requiredForCompletion: assessmentVersions.requiredForCompletion,
    }).from(assessments)
      .innerJoin(assessmentVersions, eq(assessmentVersions.assessmentId, assessments.id))
      .where(and(
        eq(assessments.courseVersionId, enrollment.courseVersionId),
        eq(assessmentVersions.isPublished, true),
      ))
      .orderBy(asc(assessments.position), desc(assessmentVersions.versionNumber));
    const latestByAssessment = new Map<string, typeof rows[number]>();
    for (const row of rows) if (!latestByAssessment.has(row.assessmentId)) latestByAssessment.set(row.assessmentId, row);
    const latestRows = [...latestByAssessment.values()];

    const allAssessmentVersionIds = rows.map((row) => row.assessmentVersionId);
    const attemptRows = allAssessmentVersionIds.length === 0 ? [] : await db.select({
      assessmentId: assessmentVersions.assessmentId,
      assessmentVersionId: assessmentAttempts.assessmentVersionId,
      attemptVersionNumber: assessmentVersions.versionNumber,
      attemptNumber: assessmentAttempts.attemptNumber,
      status: assessmentAttempts.status,
      startedAt: assessmentAttempts.startedAt,
      score: assessmentAttempts.score,
      passed: assessmentAttempts.passed,
      id: assessmentAttempts.id,
    }).from(assessmentAttempts)
      .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
      .where(and(
        eq(assessmentAttempts.enrollmentId, enrollment.id),
        inArray(assessmentAttempts.assessmentVersionId, allAssessmentVersionIds),
      )).orderBy(desc(assessmentAttempts.startedAt));

    response.status(200).json({
      data: {
        assessments: latestRows.map((row) => {
          const attempts = attemptRows.filter((attempt) => attempt.assessmentId === row.assessmentId);
          const latest = attempts[0];
          const currentVersionAttempts = attemptRows.filter((attempt) => attempt.assessmentVersionId === row.assessmentVersionId);
          return {
            ...row,
            attemptsUsed: currentVersionAttempts.length,
            latestAttempt: latest ? {
              id: latest.id,
              attemptNumber: latest.attemptNumber,
              versionNumber: latest.attemptVersionNumber,
              status: latest.status,
              score: latest.score,
              passed: latest.passed,
            } : null,
            canStartAttempt: currentVersionAttempts.length < row.attemptLimit,
          };
        }),
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/enrollments/:enrollmentId/:assessmentVersionId/attempts', ...requireLearner, requireTrustedOrigin, async (request, response, next) => {
  try {
    const enrollmentId = request.params.enrollmentId as string;
    const assessmentVersionId = request.params.assessmentVersionId as string;
    const result = await db.transaction(async (tx) => {
      const [enrollment] = await tx.select().from(enrollments).where(and(
        eq(enrollments.id, enrollmentId),
        eq(enrollments.userId, request.auth!.userId),
        inArray(enrollments.status, ['active', 'completed']),
      )).for('update').limit(1);
      if (!enrollment) return { error: 'ENROLLMENT_NOT_FOUND' as const };

      const [version] = await tx.select().from(assessmentVersions).where(and(
        eq(assessmentVersions.id, assessmentVersionId),
        eq(assessmentVersions.courseVersionId, enrollment.courseVersionId),
        eq(assessmentVersions.isPublished, true),
      )).limit(1);
      if (!version) return { error: 'ASSESSMENT_NOT_FOUND' as const };

      const [assessment] = await tx.select().from(assessments)
        .where(eq(assessments.id, version.assessmentId)).limit(1);
      if (!assessment) return { error: 'ASSESSMENT_NOT_FOUND' as const };
      const [latestPublishedVersion] = await tx.select({ id: assessmentVersions.id })
        .from(assessmentVersions)
        .where(and(
          eq(assessmentVersions.assessmentId, assessment.id),
          eq(assessmentVersions.isPublished, true),
        ))
        .orderBy(desc(assessmentVersions.versionNumber))
        .limit(1);
      if (!latestPublishedVersion || latestPublishedVersion.id !== version.id) {
        return { error: 'ASSESSMENT_NOT_FOUND' as const };
      }

      const [attemptCount] = await tx.select({ value: count() }).from(assessmentAttempts).where(and(
        eq(assessmentAttempts.enrollmentId, enrollment.id),
        eq(assessmentAttempts.assessmentVersionId, version.id),
      ));
      if (attemptCount.value >= version.attemptLimit) return { error: 'ATTEMPT_LIMIT_REACHED' as const };

      const attemptNumber = attemptCount.value + 1;
      const [attempt] = await tx.insert(assessmentAttempts).values({
        enrollmentId: enrollment.id,
        courseVersionId: enrollment.courseVersionId,
        assessmentVersionId: version.id,
        attemptNumber,
        status: 'in_progress',
      }).returning();
      return { attempt, assessment: { id: assessment.id, kind: assessment.kind, title: assessment.title, instructions: assessment.instructions }, version };
    });

    if ('error' in result) {
      const messages: Record<string, { status: number; message: string }> = {
        ENROLLMENT_NOT_FOUND: { status: 404, message: 'An active enrollment for this course was not found.' },
        ASSESSMENT_NOT_FOUND: { status: 404, message: 'This assessment is not available in the enrolled course version.' },
        ATTEMPT_LIMIT_REACHED: { status: 409, message: 'You have used all attempts allowed for this assessment.' },
      };
      const errorCode = result.error as keyof typeof messages;
      const error = messages[errorCode] ?? { status: 500, message: 'The assessment request could not be completed.' };
      response.status(error.status).json({ error: { code: errorCode, message: error.message } });
      return;
    }

    const expiresAt = result.version.timeLimitMinutes
      ? new Date(result.attempt.startedAt.getTime() + result.version.timeLimitMinutes * 60_000).toISOString()
      : null;
    response.status(201).json({ data: { ...result, expiresAt } });
  } catch (error) {
    next(error);
  }
});

router.get('/attempts/:attemptId', ...requireLearner, async (request, response, next) => {
  try {
    const attemptId = request.params.attemptId as string;
    const [attempt] = await db.select({
      id: assessmentAttempts.id,
      enrollmentId: assessmentAttempts.enrollmentId,
      assessmentVersionId: assessmentAttempts.assessmentVersionId,
      attemptNumber: assessmentAttempts.attemptNumber,
      status: assessmentAttempts.status,
      startedAt: assessmentAttempts.startedAt,
      score: assessmentAttempts.score,
      maxScore: assessmentAttempts.maxScore,
      passed: assessmentAttempts.passed,
      assessmentId: assessments.id,
      title: assessments.title,
      instructions: assessments.instructions,
      kind: assessments.kind,
      passMark: assessmentVersions.passMark,
      timeLimitMinutes: assessmentVersions.timeLimitMinutes,
    }).from(assessmentAttempts)
      .innerJoin(enrollments, eq(enrollments.id, assessmentAttempts.enrollmentId))
      .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
      .innerJoin(assessments, eq(assessments.id, assessmentVersions.assessmentId))
      .where(and(
        eq(assessmentAttempts.id, attemptId),
        eq(enrollments.userId, request.auth!.userId),
      )).limit(1);
    if (!attempt) {
      response.status(404).json({ error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } });
      return;
    }

    const expiresAt = attempt.timeLimitMinutes
      ? new Date(attempt.startedAt.getTime() + attempt.timeLimitMinutes * 60_000)
      : null;
    let effectiveStatus = attempt.status;
    if (effectiveStatus === 'in_progress' && expiresAt && expiresAt.getTime() <= Date.now()) {
      await db.update(assessmentAttempts).set({
        status: 'voided',
        submittedAt: new Date(),
      }).where(and(
        eq(assessmentAttempts.id, attemptId),
        eq(assessmentAttempts.status, 'in_progress'),
      ));
      effectiveStatus = 'voided';
    }

    const questions = attempt.kind === 'quiz'
      ? await db.select().from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentVersionId, attempt.assessmentVersionId))
        .orderBy(asc(assessmentQuestions.position))
      : [];
    const questionIds = questions.map((question) => question.id);
    const options = questionIds.length === 0 ? [] : await db.select({
      id: assessmentOptions.id,
      questionId: assessmentOptions.questionId,
      label: assessmentOptions.label,
      optionText: assessmentOptions.optionText,
      position: assessmentOptions.position,
    }).from(assessmentOptions).where(inArray(assessmentOptions.questionId, questionIds))
      .orderBy(asc(assessmentOptions.position));

    const rubric = attempt.kind === 'assignment'
      ? await db.select({
        id: rubricCriteria.id,
        name: rubricCriteria.name,
        description: rubricCriteria.description,
        maxPoints: rubricCriteria.maxPoints,
        position: rubricCriteria.position,
      }).from(rubricCriteria)
        .where(eq(rubricCriteria.assessmentVersionId, attempt.assessmentVersionId))
        .orderBy(asc(rubricCriteria.position))
      : [];

    response.status(200).json({
      data: {
        attempt: { ...attempt, status: effectiveStatus, expiresAt: expiresAt?.toISOString() ?? null },
        questions: questions.map((question) => ({
          id: question.id,
          questionType: question.questionType,
          prompt: question.prompt,
          points: question.points,
          position: question.position,
          options: options.filter((option) => option.questionId === question.id),
        })),
        rubric,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.post('/attempts/:attemptId/submit', ...requireLearner, requireTrustedOrigin, async (request, response, next) => {
  try {
    const attemptId = request.params.attemptId as string;
    const body = isRecord(request.body) ? request.body : {};
    const result = await db.transaction(async (tx) => {
      const [attempt] = await tx.select({
        attempt: assessmentAttempts,
        assessment: assessments,
        version: assessmentVersions,
        ownerId: enrollments.userId,
      }).from(assessmentAttempts)
        .innerJoin(enrollments, eq(enrollments.id, assessmentAttempts.enrollmentId))
        .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
        .innerJoin(assessments, eq(assessments.id, assessmentVersions.assessmentId))
        .where(and(
          eq(assessmentAttempts.id, attemptId),
          eq(enrollments.userId, request.auth!.userId),
        )).for('update').limit(1);
      if (!attempt) return { error: 'ATTEMPT_NOT_FOUND' as const };
      if (attempt.attempt.status !== 'in_progress') return { error: 'ATTEMPT_NOT_OPEN' as const };
      if (attempt.version.timeLimitMinutes) {
        const deadline = attempt.attempt.startedAt.getTime() + attempt.version.timeLimitMinutes * 60_000;
        if (Date.now() >= deadline) {
          await tx.update(assessmentAttempts).set({
            status: 'voided',
            submittedAt: new Date(),
          }).where(eq(assessmentAttempts.id, attemptId));
          return { error: 'ATTEMPT_EXPIRED' as const };
        }
      }

      if (attempt.assessment.kind === 'assignment') {
        const bodyText = requiredText(body.bodyText, 100_000);
        if (!bodyText) return { error: 'ASSIGNMENT_RESPONSE_REQUIRED' as const };
        const [submission] = await tx.insert(assignmentSubmissions).values({
          attemptId,
          bodyText,
          status: 'submitted',
        }).returning();
        const [updatedAttempt] = await tx.update(assessmentAttempts).set({
          status: 'submitted',
          submittedAt: new Date(),
        }).where(eq(assessmentAttempts.id, attemptId)).returning();
        return { submission, attempt: updatedAttempt };
      }

      const questionRows = await tx.select().from(assessmentQuestions)
        .where(eq(assessmentQuestions.assessmentVersionId, attempt.version.id))
        .orderBy(asc(assessmentQuestions.position));
      const optionRows = await tx.select().from(assessmentOptions)
        .where(inArray(assessmentOptions.questionId, questionRows.map((question) => question.id)));
      const answerInput = body.answers === undefined ? [] : body.answers;
      if (!Array.isArray(answerInput)) return { error: 'INVALID_ANSWERS' as const };

      const provided = new Map<string, string[]>();
      for (const answer of answerInput) {
        if (!isRecord(answer) || typeof answer.questionId !== 'string' ||
          !Array.isArray(answer.optionIds) || answer.optionIds.some((id) => typeof id !== 'string')) {
          return { error: 'INVALID_ANSWERS' as const };
        }
        if (provided.has(answer.questionId)) return { error: 'DUPLICATE_QUESTION_ANSWER' as const };
        provided.set(answer.questionId, answer.optionIds as string[]);
      }
      const questionIds = new Set(questionRows.map((question) => question.id));
      if ([...provided.keys()].some((questionId) => !questionIds.has(questionId))) return { error: 'INVALID_ANSWERS' as const };

      const answersToInsert = [];
      let score = 0;
      let maximumScore = 0;
      for (const question of questionRows) {
        const questionOptions = optionRows.filter((option) => option.questionId === question.id);
        const selected = provided.get(question.id) ?? [];
        const uniqueSelected = new Set(selected);
        if (uniqueSelected.size !== selected.length || selected.some((id) => !questionOptions.some((option) => option.id === id))) {
          return { error: 'INVALID_ANSWERS' as const };
        }
        const correct = questionOptions.filter((option) => option.isCorrect).map((option) => option.id);
        const isCorrect = correct.length === uniqueSelected.size && correct.every((id) => uniqueSelected.has(id));
        const points = Number(question.points);
        maximumScore += points;
        const awarded = isCorrect ? points : 0;
        score += awarded;
        answersToInsert.push({
          attemptId,
          assessmentVersionId: attempt.version.id,
          questionId: question.id,
          answer: { optionIds: selected },
          awardedPoints: awarded.toFixed(2),
        });
      }
      await tx.insert(attemptAnswers).values(answersToInsert);
      const passed = maximumScore > 0 && (score / maximumScore) * 100 >= Number(attempt.version.passMark);
      const [updatedAttempt] = await tx.update(assessmentAttempts).set({
        status: 'graded',
        submittedAt: new Date(),
        gradedAt: new Date(),
        score: score.toFixed(2),
        maxScore: maximumScore.toFixed(2),
        passed,
      }).where(eq(assessmentAttempts.id, attemptId)).returning();
      return { attempt: updatedAttempt };
    });

    if ('error' in result) {
      const statuses: Record<string, number> = {
        ATTEMPT_NOT_FOUND: 404,
        ATTEMPT_NOT_OPEN: 409,
        ATTEMPT_EXPIRED: 409,
        ASSIGNMENT_RESPONSE_REQUIRED: 400,
        INVALID_ANSWERS: 400,
        DUPLICATE_QUESTION_ANSWER: 400,
      };
      const messages: Record<string, string> = {
        ATTEMPT_NOT_FOUND: 'Attempt not found.',
        ATTEMPT_NOT_OPEN: 'This attempt has already been submitted.',
        ATTEMPT_EXPIRED: 'The allowed time for this attempt has expired. Start another attempt if one remains.',
        ASSIGNMENT_RESPONSE_REQUIRED: 'Provide written assignment content before submitting.',
        INVALID_ANSWERS: 'Answers must reference valid questions and options from this assessment.',
        DUPLICATE_QUESTION_ANSWER: 'Provide at most one answer per question.',
      };
      const errorCode = result.error as keyof typeof statuses;
      response.status(statuses[errorCode] ?? 500).json({ error: { code: errorCode, message: messages[errorCode] ?? 'The assessment request could not be completed.' } });
      return;
    }

    await synchronizeEnrollmentCompletion(result.attempt.enrollmentId);
    response.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
});

router.get('/attempts/:attemptId/result', ...requireLearner, async (request, response, next) => {
  try {
    const attemptId = request.params.attemptId as string;
    const [attempt] = await db.select({
      attempt: assessmentAttempts,
      kind: assessments.kind,
      title: assessments.title,
      passMark: assessmentVersions.passMark,
      enrollmentUserId: enrollments.userId,
    }).from(assessmentAttempts)
      .innerJoin(enrollments, eq(enrollments.id, assessmentAttempts.enrollmentId))
      .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
      .innerJoin(assessments, eq(assessments.id, assessmentVersions.assessmentId))
      .where(and(
        eq(assessmentAttempts.id, attemptId),
        eq(enrollments.userId, request.auth!.userId),
      )).limit(1);
    if (!attempt) {
      response.status(404).json({ error: { code: 'ATTEMPT_NOT_FOUND', message: 'Attempt not found.' } });
      return;
    }

    const [submission] = await db.select().from(assignmentSubmissions)
      .where(eq(assignmentSubmissions.attemptId, attemptId)).limit(1);
    const [grade] = await db.select().from(gradeRecords)
      .where(eq(gradeRecords.attemptId, attemptId))
      .orderBy(desc(gradeRecords.revisionNumber)).limit(1);
    const rubricScores = grade ? await db.select({
      criterionId: gradeRubricScores.criterionId,
      awardedPoints: gradeRubricScores.awardedPoints,
      assessorComment: gradeRubricScores.assessorComment,
      criterionName: rubricCriteria.name,
      maxPoints: rubricCriteria.maxPoints,
    }).from(gradeRubricScores)
      .innerJoin(rubricCriteria, eq(rubricCriteria.id, gradeRubricScores.criterionId))
      .where(eq(gradeRubricScores.gradeRecordId, grade.id)) : [];

    response.status(200).json({
      data: {
        attempt: attempt.attempt,
        assessment: { title: attempt.title, kind: attempt.kind, passMark: attempt.passMark },
        submission: submission ?? null,
        grade: grade ? { ...grade, rubricScores } : null,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/courses/:courseId/submissions', requireAuthenticatedUser, requireCourseAssessor(), async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const rows = await db.select({
      attemptId: assessmentAttempts.id,
      attemptNumber: assessmentAttempts.attemptNumber,
      submittedAt: assessmentAttempts.submittedAt,
      status: assessmentAttempts.status,
      learnerId: enrollments.userId,
      learnerName: users.displayName,
      assessmentTitle: assessments.title,
      assessmentVersionId: assessmentVersions.id,
      enrollmentId: enrollments.id,
      submissionId: assignmentSubmissions.id,
      bodyText: assignmentSubmissions.bodyText,
      submissionStatus: assignmentSubmissions.status,
    }).from(assessmentAttempts)
      .innerJoin(enrollments, eq(enrollments.id, assessmentAttempts.enrollmentId))
      .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
      .innerJoin(assessments, eq(assessments.id, assessmentVersions.assessmentId))
      .innerJoin(assignmentSubmissions, eq(assignmentSubmissions.attemptId, assessmentAttempts.id))
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(and(
        eq(enrollments.courseId, courseId),
        inArray(assessmentAttempts.status, ['submitted', 'graded']),
      ))
      .orderBy(asc(assignmentSubmissions.submittedAt));
    response.status(200).json({ data: { submissions: rows } });
  } catch (error) {
    next(error);
  }
});

router.get('/courses/:courseId/submissions/:attemptId', requireAuthenticatedUser, requireCourseAssessor(), async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const attemptId = request.params.attemptId as string;
    const [record] = await db.select({
      attemptId: assessmentAttempts.id,
      attemptNumber: assessmentAttempts.attemptNumber,
      status: assessmentAttempts.status,
      submittedAt: assessmentAttempts.submittedAt,
      score: assessmentAttempts.score,
      maxScore: assessmentAttempts.maxScore,
      passed: assessmentAttempts.passed,
      learnerId: enrollments.userId,
      learnerName: users.displayName,
      assessmentVersionId: assessmentVersions.id,
      assessmentTitle: assessments.title,
      submissionId: assignmentSubmissions.id,
      bodyText: assignmentSubmissions.bodyText,
      attachmentKey: assignmentSubmissions.attachmentKey,
      submissionStatus: assignmentSubmissions.status,
    }).from(assessmentAttempts)
      .innerJoin(enrollments, eq(enrollments.id, assessmentAttempts.enrollmentId))
      .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
      .innerJoin(assessments, eq(assessments.id, assessmentVersions.assessmentId))
      .innerJoin(assignmentSubmissions, eq(assignmentSubmissions.attemptId, assessmentAttempts.id))
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(and(
        eq(enrollments.courseId, courseId),
        eq(assessmentAttempts.id, attemptId),
      )).limit(1);
    if (!record) {
      response.status(404).json({ error: { code: 'SUBMISSION_NOT_FOUND', message: 'The assignment submission was not found for this course.' } });
      return;
    }
    const rubric = await db.select({
      id: rubricCriteria.id,
      name: rubricCriteria.name,
      description: rubricCriteria.description,
      maxPoints: rubricCriteria.maxPoints,
      position: rubricCriteria.position,
    }).from(rubricCriteria)
      .where(eq(rubricCriteria.assessmentVersionId, record.assessmentVersionId))
      .orderBy(asc(rubricCriteria.position));
    response.status(200).json({ data: { submission: record, rubric } });
  } catch (error) {
    next(error);
  }
});

router.post('/courses/:courseId/attempts/:attemptId/grade', requireAuthenticatedUser, requireCourseAssessor(), requireTrustedOrigin, async (request, response, next) => {
  try {
    const courseId = request.params.courseId as string;
    const attemptId = request.params.attemptId as string;
    const body = isRecord(request.body) ? request.body : {};
    const feedback = optionalText(body.feedback, 20_000);
    if (body.feedback !== undefined && feedback === null) {
      response.status(400).json({ error: { code: 'INVALID_FEEDBACK', message: 'Feedback must be 20,000 characters or fewer.' } });
      return;
    }
    const rubricScoresInput = body.rubricScores;
    if (!Array.isArray(rubricScoresInput)) {
      response.status(400).json({ error: { code: 'RUBRIC_SCORES_REQUIRED', message: 'Provide a score for each rubric criterion.' } });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [attempt] = await tx.select({
        attempt: assessmentAttempts,
        enrollment: enrollments,
        assessment: assessments,
      }).from(assessmentAttempts)
        .innerJoin(enrollments, eq(enrollments.id, assessmentAttempts.enrollmentId))
        .innerJoin(assessmentVersions, eq(assessmentVersions.id, assessmentAttempts.assessmentVersionId))
        .innerJoin(assessments, eq(assessments.id, assessmentVersions.assessmentId))
        .where(and(
          eq(assessmentAttempts.id, attemptId),
          eq(enrollments.courseId, courseId),
        )).for('update').limit(1);
      if (!attempt) return { error: 'ATTEMPT_NOT_FOUND' as const };
      if (attempt.assessment.kind !== 'assignment') return { error: 'NOT_AN_ASSIGNMENT' as const };
      if (attempt.attempt.status !== 'submitted' && attempt.attempt.status !== 'graded') return { error: 'SUBMISSION_NOT_READY' as const };

      const criteria = await tx.select().from(rubricCriteria)
        .where(eq(rubricCriteria.assessmentVersionId, attempt.attempt.assessmentVersionId))
        .orderBy(asc(rubricCriteria.position));
      if (criteria.length === 0 || rubricScoresInput.length !== criteria.length) {
        return { error: 'INVALID_RUBRIC_SCORES' as const };
      }

      const scores = new Map<string, { awardedPoints: number; assessorComment: string | null }>();
      for (const value of rubricScoresInput) {
        if (!isRecord(value) || typeof value.criterionId !== 'string' || scores.has(value.criterionId)) {
          return { error: 'INVALID_RUBRIC_SCORES' as const };
        }
        const awardedPoints = Number(value.awardedPoints);
        const assessorComment = optionalText(value.assessorComment, 4_000);
        if (!Number.isFinite(awardedPoints) || awardedPoints < 0 ||
          (value.assessorComment !== undefined && assessorComment === null && value.assessorComment !== '')) {
          return { error: 'INVALID_RUBRIC_SCORES' as const };
        }
        scores.set(value.criterionId, { awardedPoints, assessorComment });
      }
      if (criteria.some((criterion) => !scores.has(criterion.id) ||
        scores.get(criterion.id)!.awardedPoints > Number(criterion.maxPoints))) {
        return { error: 'INVALID_RUBRIC_SCORES' as const };
      }

      const totalScore = criteria.reduce((total, criterion) => total + scores.get(criterion.id)!.awardedPoints, 0);
      const maximumScore = criteria.reduce((total, criterion) => total + Number(criterion.maxPoints), 0);
      const [gradeCount] = await tx.select({ value: count() }).from(gradeRecords)
        .where(eq(gradeRecords.attemptId, attemptId));
      const revisionNumber = gradeCount.value + 1;
      const [grade] = await tx.insert(gradeRecords).values({
        attemptId,
        assessmentVersionId: attempt.attempt.assessmentVersionId,
        graderId: request.auth!.userId,
        revisionNumber,
        totalScore: totalScore.toFixed(2),
        maximumScore: maximumScore.toFixed(2),
        feedback,
        isFinal: true,
      }).returning();

      await tx.insert(gradeRubricScores).values(criteria.map((criterion) => ({
        gradeRecordId: grade.id,
        assessmentVersionId: attempt.attempt.assessmentVersionId,
        criterionId: criterion.id,
        awardedPoints: scores.get(criterion.id)!.awardedPoints.toFixed(2),
        assessorComment: scores.get(criterion.id)!.assessorComment,
      })));

      const passMark = Number((await tx.select({ passMark: assessmentVersions.passMark })
        .from(assessmentVersions)
        .where(eq(assessmentVersions.id, attempt.attempt.assessmentVersionId)).limit(1))[0].passMark);
      const passed = maximumScore > 0 && (totalScore / maximumScore) * 100 >= passMark;
      const [updatedAttempt] = await tx.update(assessmentAttempts).set({
        status: 'graded',
        gradedAt: new Date(),
        score: totalScore.toFixed(2),
        maxScore: maximumScore.toFixed(2),
        passed,
      }).where(eq(assessmentAttempts.id, attemptId)).returning();
      await tx.update(assignmentSubmissions).set({ status: 'graded', updatedAt: new Date() })
        .where(eq(assignmentSubmissions.attemptId, attemptId));

      return { grade, attempt: updatedAttempt, passed, maximumScore };
    });

    if ('error' in result) {
      const statuses: Record<string, number> = {
        ATTEMPT_NOT_FOUND: 404,
        NOT_AN_ASSIGNMENT: 409,
        SUBMISSION_NOT_READY: 409,
        INVALID_RUBRIC_SCORES: 400,
      };
      const messages: Record<string, string> = {
        ATTEMPT_NOT_FOUND: 'The assignment submission was not found for this course.',
        NOT_AN_ASSIGNMENT: 'Only assignment submissions can be manually graded.',
        SUBMISSION_NOT_READY: 'This assignment has not been submitted.',
        INVALID_RUBRIC_SCORES: 'Provide exactly one valid score per rubric criterion, within its maximum points.',
      };
      const errorCode = result.error as keyof typeof statuses;
      response.status(statuses[errorCode] ?? 500).json({ error: { code: errorCode, message: messages[errorCode] ?? 'The grading request could not be completed.' } });
      return;
    }

    await synchronizeEnrollmentCompletion(result.attempt.enrollmentId);
    response.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
});

export { router as assessmentsRouter };
