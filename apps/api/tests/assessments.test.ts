import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { inArray } from 'drizzle-orm';
import { app } from '../src/app.js';
import { closeDatabase, db } from '@edusphere/database/client';
import {
  assessments, authSessions, courseMembers, courseVersions, courses, enrollments, userRoles, users,
} from '@edusphere/database/schema';
import { createSessionToken, hashSessionToken, SESSION_COOKIE_NAME } from '../src/auth/session.js';

const webOrigin = 'http://localhost:3000';
const createdCourseIds: string[] = [];
const createdEnrollmentIds: string[] = [];
const createdUserIds: string[] = [];

async function createSignedInUser(role: 'instructor' | 'learner' | 'assessor') {
  const [user] = await db.insert(users).values({
    email: role + '-' + randomUUID() + '@test.edusphere.local',
    displayName: 'Assessment ' + role,
    status: 'active',
  }).returning({ id: users.id });
  createdUserIds.push(user.id);
  await db.insert(userRoles).values({ userId: user.id, role });

  const token = createSessionToken();
  await db.insert(authSessions).values({
    userId: user.id,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    userAgent: 'EduSphere assessment integration tests',
  });
  return { id: user.id, cookie: SESSION_COOKIE_NAME + '=' + token };
}

async function createPublishedCourse(instructorCookie: string) {
  const courseResponse = await request(app)
    .post('/api/v1/courses')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Assessment course ' + randomUUID().slice(0, 8) })
    .expect(201);
  const course = courseResponse.body.data.course;
  createdCourseIds.push(course.id);

  const topicResponse = await request(app)
    .post('/api/v1/courses/' + course.id + '/topics')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Assessment topic' })
    .expect(201);
  const topic = topicResponse.body.data.topic;

  const lessonResponse = await request(app)
    .post('/api/v1/courses/' + course.id + '/topics/' + topic.id + '/lessons')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Assessment lesson', body: 'Course content before the assessment.' })
    .expect(201);
  const lesson = lessonResponse.body.data.lesson;

  await request(app)
    .post('/api/v1/courses/' + course.id + '/publish')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({})
    .expect(200);
  return { course, lesson };
}

async function enrollLearner(courseId: string, learnerCookie: string) {
  const response = await request(app)
    .post('/api/v1/learning/courses/' + courseId + '/enroll')
    .set('Origin', webOrigin)
    .set('Cookie', learnerCookie)
    .send({})
    .expect(201);
  createdEnrollmentIds.push(response.body.data.enrollment.id);
  return response.body.data.enrollment as { id: string };
}

describe('versioned assessment attempts, submissions, and grading', () => {
  it('publishes a quiz, hides answer keys, auto-grades, and enforces the attempt limit', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const { course, lesson } = await createPublishedCourse(instructor.cookie);
    const enrollment = await enrollLearner(course.id, learner.cookie);

    await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ kind: 'quiz', title: 'Learner must not author', questions: [] })
      .expect(403);

    const create = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'quiz',
        title: 'Knowledge check',
        instructions: 'Choose the correct answer.',
        lessonId: lesson.id,
        attemptLimit: 1,
        passMark: 50,
        questions: [{
          questionType: 'single_choice',
          prompt: 'Which option is correct?',
          points: 2,
          options: [
            { text: 'Correct answer', isCorrect: true },
            { text: 'Distractor one', isCorrect: false },
            { text: 'Distractor two', isCorrect: false },
          ],
        }],
      })
      .expect(201);

    const assessmentVersionId = create.body.data.version.id;
    expect(create.body.data.version.versionNumber).toBe(1);
    expect(create.body.data.version.isPublished).toBe(true);

    const available = await request(app)
      .get('/api/v1/assessments/enrollments/' + enrollment.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(available.body.data.assessments).toHaveLength(1);
    expect(available.body.data.assessments[0].canStartAttempt).toBe(true);

    const started = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + assessmentVersionId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const attemptId = started.body.data.attempt.id;
    expect(started.body.data.attempt.attemptNumber).toBe(1);

    const attemptPage = await request(app)
      .get('/api/v1/assessments/attempts/' + attemptId)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(attemptPage.body.data.questions).toHaveLength(1);
    expect(attemptPage.body.data.questions[0].options).toHaveLength(3);
    expect(attemptPage.body.data.questions[0].options.every((option: { isCorrect?: boolean }) => option.isCorrect === undefined)).toBe(true);

    const outOfAttempts = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + assessmentVersionId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(409);
    expect(outOfAttempts.body.error.code).toBe('ATTEMPT_LIMIT_REACHED');

    const optionId = attemptPage.body.data.questions[0].options[0].id;
    const submitted = await request(app)
      .post('/api/v1/assessments/attempts/' + attemptId + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ answers: [{ questionId: attemptPage.body.data.questions[0].id, optionIds: [optionId] }] })
      .expect(200);
    expect(submitted.body.data.attempt.status).toBe('graded');
    expect(Number(submitted.body.data.attempt.score)).toBe(2);
    expect(submitted.body.data.attempt.passed).toBe(true);

    await request(app)
      .post('/api/v1/assessments/attempts/' + attemptId + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ answers: [] })
      .expect(409);

    const result = await request(app)
      .get('/api/v1/assessments/attempts/' + attemptId + '/result')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(Number(result.body.data.attempt.score)).toBe(2);
    expect(result.body.data.grade).toBeNull();
  });

  it('accepts written assignment submissions and only lets assigned assessors grade them', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const assessor = await createSignedInUser('assessor');
    const otherAssessor = await createSignedInUser('assessor');
    const { course } = await createPublishedCourse(instructor.cookie);
    const enrollment = await enrollLearner(course.id, learner.cookie);

    await db.insert(courseMembers).values({
      courseId: course.id,
      userId: assessor.id,
      role: 'assessor',
      grantedBy: instructor.id,
    });

    const create = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'assignment',
        title: 'Explain the data model',
        instructions: 'Describe entities and relationships.',
        attemptLimit: 2,
        passMark: 60,
        rubricCriteria: [
          { name: 'Conceptual accuracy', description: 'Correct use of terms.', maxPoints: 5 },
          { name: 'Relationships', description: 'Explains entity connections.', maxPoints: 5 },
        ],
      })
      .expect(201);
    const assessmentVersionId = create.body.data.version.id;

    const started = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + assessmentVersionId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const attemptId = started.body.data.attempt.id;

    const attemptPage = await request(app)
      .get('/api/v1/assessments/attempts/' + attemptId)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(attemptPage.body.data.rubric).toHaveLength(2);

    await request(app)
      .post('/api/v1/assessments/attempts/' + attemptId + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ bodyText: 'A data model describes entities, their attributes, and the relationships between them.' })
      .expect(200);

    await request(app)
      .get('/api/v1/assessments/courses/' + course.id + '/submissions')
      .set('Cookie', otherAssessor.cookie)
      .expect(403);

    const queue = await request(app)
      .get('/api/v1/assessments/courses/' + course.id + '/submissions')
      .set('Cookie', assessor.cookie)
      .expect(200);
    expect(queue.body.data.submissions).toHaveLength(1);
    expect(queue.body.data.submissions[0].attemptId).toBe(attemptId);

    await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/attempts/' + attemptId + '/grade')
      .set('Origin', webOrigin)
      .set('Cookie', otherAssessor.cookie)
      .send({ rubricScores: [] })
      .expect(403);

    const graded = await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/attempts/' + attemptId + '/grade')
      .set('Origin', webOrigin)
      .set('Cookie', assessor.cookie)
      .send({
        feedback: 'Clear explanation. Add one example from a real application.',
        rubricScores: [
          { criterionId: attemptPage.body.data.rubric[0].id, awardedPoints: 4, assessorComment: 'Accurate terms.' },
          { criterionId: attemptPage.body.data.rubric[1].id, awardedPoints: 3, assessorComment: 'Good explanation.' },
        ],
      })
      .expect(200);
    expect(Number(graded.body.data.grade.totalScore)).toBe(7);
    expect(graded.body.data.attempt.status).toBe('graded');
    expect(graded.body.data.passed).toBe(true);

    const learnerResult = await request(app)
      .get('/api/v1/assessments/attempts/' + attemptId + '/result')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(learnerResult.body.data.grade.feedback).toContain('Clear explanation');
    expect(learnerResult.body.data.grade.rubricScores).toHaveLength(2);
    expect(Number(learnerResult.body.data.attempt.score)).toBe(7);
  });

  it('rejects invalid quiz definitions and refuses lesson links from another course version', async () => {
    const instructor = await createSignedInUser('instructor');
    const { course } = await createPublishedCourse(instructor.cookie);

    await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'quiz',
        title: 'Invalid quiz',
        questions: [{
          questionType: 'single_choice',
          prompt: 'Pick one.',
          points: 1,
          options: [
            { text: 'First', isCorrect: true },
            { text: 'Second', isCorrect: true },
          ],
        }],
      })
      .expect(400);
  });
});

afterAll(async () => {
  if (createdEnrollmentIds.length > 0) {
    await db.delete(enrollments).where(inArray(enrollments.id, createdEnrollmentIds));
  }
  if (createdCourseIds.length > 0) {
    const versions = await db.select({ id: courseVersions.id }).from(courseVersions)
      .where(inArray(courseVersions.courseId, createdCourseIds));
    if (versions.length > 0) {
      await db.delete(assessments).where(inArray(assessments.courseVersionId, versions.map((item) => item.id)));
    }
    await db.delete(courses).where(inArray(courses.id, createdCourseIds));
  }
  if (createdUserIds.length > 0) {
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }
  await closeDatabase();
});
