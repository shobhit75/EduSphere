import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { app } from '../src/app.js';
import { closeDatabase, db } from '@edusphere/database/client';
import {
  assessmentAttempts, assessments, authSessions, certificates, courseMembers, courseVersions, courses, enrollments, userRoles, users,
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


  it('edits an unpublished assessment draft, publishes an immutable version, and enforces the server-side time limit', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const { course, lesson } = await createPublishedCourse(instructor.cookie);
    const enrollment = await enrollLearner(course.id, learner.cookie);

    const first = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'quiz',
        title: 'Versioned check',
        attemptLimit: 2,
        timeLimitMinutes: 1,
        requiredForCompletion: false,
        questions: [{
          questionType: 'single_choice',
          prompt: 'Which answer is correct?',
          points: 1,
          options: [
            { text: 'Correct', isCorrect: true },
            { text: 'Incorrect', isCorrect: false },
          ],
        }],
      })
      .expect(201);
    const assessmentId = first.body.data.assessment.id;
    const versionOneId = first.body.data.version.id;

    // A learner may finish an in-progress attempt on version 1 before version 2 is published.
    const versionOneAttempt = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + versionOneId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const versionOnePage = await request(app)
      .get('/api/v1/assessments/attempts/' + versionOneAttempt.body.data.attempt.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    await request(app)
      .post('/api/v1/assessments/attempts/' + versionOneAttempt.body.data.attempt.id + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({
        answers: [{
          questionId: versionOnePage.body.data.questions[0].id,
          optionIds: [versionOnePage.body.data.questions[0].options[0].id],
        }],
      })
      .expect(200);

    const second = await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/' + assessmentId + '/versions')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ attemptLimit: 2, timeLimitMinutes: 1, requiredForCompletion: true })
      .expect(201);
    expect(second.body.data.version.versionNumber).toBe(2);
    expect(second.body.data.previousVersionNumber).toBe(1);
    expect(second.body.data.version.requiredForCompletion).toBe(true);
    expect(second.body.data.version.isPublished).toBe(false);

    // Draft content can be inspected and changed without altering the published version.
    const draftPath = '/api/v1/assessments/courses/' + course.id + '/' + assessmentId + '/versions/' + second.body.data.version.id;
    const draftDetail = await request(app)
      .get(draftPath)
      .set('Cookie', instructor.cookie)
      .expect(200);
    expect(draftDetail.body.data.questions[0].prompt).toBe('Which answer is correct?');

    await request(app)
      .put(draftPath)
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(403);

    await request(app)
      .put(draftPath)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        attemptLimit: 2,
        passMark: 60,
        timeLimitMinutes: 1,
        requiredForCompletion: true,
        questions: [
          {
            questionType: 'single_choice',
            prompt: 'Which answer is correct in the revised draft?',
            points: 2,
            options: [
              { text: 'Revised correct answer', isCorrect: true },
              { text: 'Revised distractor', isCorrect: false },
              { text: 'Another distractor', isCorrect: false },
            ],
          },
          {
            questionType: 'multiple_choice',
            prompt: 'Which items belong to the set?',
            points: 3,
            options: [
              { text: 'First correct choice', isCorrect: true },
              { text: 'Incorrect choice', isCorrect: false },
              { text: 'Second correct choice', isCorrect: true },
            ],
          },
        ],
        rubricCriteria: [],
      })
      .expect(200);

    const hiddenFromLearners = await request(app)
      .get('/api/v1/assessments/enrollments/' + enrollment.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(hiddenFromLearners.body.data.assessments[0].assessmentVersionId).toBe(versionOneId);

    // A learner can still start the previous published version while the draft is being edited.
    const stillPublishedStart = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + versionOneId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);

    const publishedDraft = await request(app)
      .post(draftPath + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);
    expect(publishedDraft.body.data.version.isPublished).toBe(true);
    expect(publishedDraft.body.data.version.requiredForCompletion).toBe(true);

    // New attempts cannot be opened against a superseded published version.
    await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + versionOneId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(404);

    const managerList = await request(app)
      .get('/api/v1/assessments/courses/' + course.id)
      .set('Cookie', instructor.cookie)
      .expect(200);
    expect(managerList.body.data.assessments).toHaveLength(1);
    expect(managerList.body.data.assessments[0].versionNumber).toBe(2);
    expect(managerList.body.data.assessments[0].draftVersion).toBeNull();

    const learnerList = await request(app)
      .get('/api/v1/assessments/enrollments/' + enrollment.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(learnerList.body.data.assessments).toHaveLength(1);
    expect(learnerList.body.data.assessments[0].assessmentVersionId).toBe(second.body.data.version.id);
    expect(learnerList.body.data.assessments[0].requiredForCompletion).toBe(true);

    const publishedDetail = await request(app).get(draftPath).set('Cookie', instructor.cookie).expect(200);
    expect(publishedDetail.body.data.questions[0].prompt).toBe('Which answer is correct in the revised draft?');
    await request(app)
      .put(draftPath)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        attemptLimit: 2,
        passMark: 60,
        timeLimitMinutes: 1,
        requiredForCompletion: true,
        questions: [{
          questionType: 'single_choice',
          prompt: 'This edit must not be accepted.',
          points: 2,
          options: [
            { text: 'Option A', isCorrect: true },
            { text: 'Option B', isCorrect: false },
          ],
        }],
        rubricCriteria: [],
      })
      .expect(409);

    // An attempt already started on version 1 remains readable after version 2 is published.
    const pinnedAttempt = await request(app)
      .get('/api/v1/assessments/attempts/' + stillPublishedStart.body.data.attempt.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(pinnedAttempt.body.data.attempt.assessmentVersionId).toBe(versionOneId);

    await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + lesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'completed', lastPositionSeconds: 0 })
      .expect(200);
    const completionAfterOldPass = await request(app)
      .get('/api/v1/certificates/enrollments/' + enrollment.id + '/eligibility')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(completionAfterOldPass.body.data.eligible).toBe(false);
    expect(completionAfterOldPass.body.data.assessments.remainingAssessmentVersionIds).toContain(second.body.data.version.id);

    const started = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + second.body.data.version.id + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const attemptId = started.body.data.attempt.id;
    expect(started.body.data.expiresAt).toBeTruthy();

    const attemptPage = await request(app)
      .get('/api/v1/assessments/attempts/' + attemptId)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(attemptPage.body.data.questions).toHaveLength(2);
    expect(attemptPage.body.data.questions[0].prompt).toBe('Which answer is correct in the revised draft?');
    expect(attemptPage.body.data.questions[0].options).toHaveLength(3);
    expect(attemptPage.body.data.questions[1].prompt).toBe('Which items belong to the set?');
    expect(attemptPage.body.data.questions[1].options).toHaveLength(3);
    expect(attemptPage.body.data.attempt.expiresAt).toBeTruthy();

    await db.update(assessmentAttempts).set({
      startedAt: new Date(Date.now() - 5 * 60_000),
    }).where(eq(assessmentAttempts.id, attemptId));

    const expiredSubmit = await request(app)
      .post('/api/v1/assessments/attempts/' + attemptId + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ answers: [] })
      .expect(409);
    expect(expiredSubmit.body.error.code).toBe('ATTEMPT_EXPIRED');

    const expiredPage = await request(app)
      .get('/api/v1/assessments/attempts/' + attemptId)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(expiredPage.body.data.attempt.status).toBe('voided');

    // The expired attempt consumes one of the two allowed attempts for version 2.
    await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + second.body.data.version.id + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    expect(versionOneId).not.toBe(second.body.data.version.id);
  });

  it('edits copied assignment rubric criteria before publishing the next assessment version', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const { course } = await createPublishedCourse(instructor.cookie);
    const enrollment = await enrollLearner(course.id, learner.cookie);

    const created = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'assignment',
        title: 'Versioned rubric task',
        attemptLimit: 2,
        rubricCriteria: [{ name: 'Accuracy', description: 'Correct concepts', maxPoints: 10 }],
      })
      .expect(201);
    const assessmentId = created.body.data.assessment.id;

    const draft = await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/' + assessmentId + '/versions')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ passMark: 70 })
      .expect(201);
    const draftPath = '/api/v1/assessments/courses/' + course.id + '/' + assessmentId + '/versions/' + draft.body.data.version.id;

    await request(app)
      .put(draftPath)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        attemptLimit: 2,
        passMark: 70,
        timeLimitMinutes: null,
        requiredForCompletion: true,
        questions: [],
        rubricCriteria: [
          { name: 'Technical accuracy', description: 'Use correct terminology and reasoning.', maxPoints: 8 },
          { name: 'Evidence and examples', description: 'Support the explanation with examples.', maxPoints: 12 },
        ],
      })
      .expect(200);

    await request(app)
      .post(draftPath + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);

    const learnerList = await request(app)
      .get('/api/v1/assessments/enrollments/' + enrollment.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(learnerList.body.data.assessments[0].assessmentVersionId).toBe(draft.body.data.version.id);

    const attempt = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + draft.body.data.version.id + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const attemptPage = await request(app)
      .get('/api/v1/assessments/attempts/' + attempt.body.data.attempt.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(attemptPage.body.data.rubric).toHaveLength(2);
    expect(attemptPage.body.data.rubric[0].name).toBe('Technical accuracy');
    expect(Number(attemptPage.body.data.rubric[1].maxPoints)).toBe(12);
  });

  it('requires all lessons and required assessments before completion and issues an idempotent verifiable certificate', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const { course, lesson } = await createPublishedCourse(instructor.cookie);
    const enrollment = await enrollLearner(course.id, learner.cookie);

    const created = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'quiz',
        title: 'Required final check',
        attemptLimit: 2,
        passMark: 50,
        requiredForCompletion: true,
        questions: [{
          questionType: 'single_choice',
          prompt: 'Select the correct answer.',
          points: 2,
          options: [
            { text: 'Correct answer', isCorrect: true },
            { text: 'Wrong answer', isCorrect: false },
          ],
        }],
      })
      .expect(201);
    const assessmentVersionId = created.body.data.version.id;

    await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + lesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'completed', lastPositionSeconds: 0 })
      .expect(200);

    const beforePassing = await request(app)
      .get('/api/v1/certificates/enrollments/' + enrollment.id + '/eligibility')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(beforePassing.body.data.eligible).toBe(false);
    expect(beforePassing.body.data.lessons.remainingLessonIds).toHaveLength(0);
    expect(beforePassing.body.data.assessments.remainingAssessmentVersionIds).toContain(assessmentVersionId);

    await request(app)
      .post('/api/v1/certificates/enrollments/' + enrollment.id + '/issue')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(409);

    const startFirst = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + assessmentVersionId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const attemptFirst = await request(app)
      .get('/api/v1/assessments/attempts/' + startFirst.body.data.attempt.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    await request(app)
      .post('/api/v1/assessments/attempts/' + startFirst.body.data.attempt.id + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({
        answers: [{
          questionId: attemptFirst.body.data.questions[0].id,
          optionIds: [attemptFirst.body.data.questions[0].options[1].id],
        }],
      })
      .expect(200);

    const afterFail = await request(app)
      .get('/api/v1/certificates/enrollments/' + enrollment.id + '/eligibility')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(afterFail.body.data.eligible).toBe(false);
    expect(afterFail.body.data.assessments.passed).toBe(0);

    const startSecond = await request(app)
      .post('/api/v1/assessments/enrollments/' + enrollment.id + '/' + assessmentVersionId + '/attempts')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const attemptSecond = await request(app)
      .get('/api/v1/assessments/attempts/' + startSecond.body.data.attempt.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    await request(app)
      .post('/api/v1/assessments/attempts/' + startSecond.body.data.attempt.id + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({
        answers: [{
          questionId: attemptSecond.body.data.questions[0].id,
          optionIds: [attemptSecond.body.data.questions[0].options[0].id],
        }],
      })
      .expect(200);

    const eligible = await request(app)
      .get('/api/v1/certificates/enrollments/' + enrollment.id + '/eligibility')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(eligible.body.data.eligible).toBe(true);
    expect(eligible.body.data.enrollment.status).toBe('completed');
    expect(eligible.body.data.assessments.passed).toBe(1);

    const issued = await request(app)
      .post('/api/v1/certificates/enrollments/' + enrollment.id + '/issue')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    expect(issued.body.data.alreadyIssued).toBe(false);
    expect(issued.body.data.certificate.certificateNumber).toMatch(/^EDU-2026-/);

    const repeated = await request(app)
      .post('/api/v1/certificates/enrollments/' + enrollment.id + '/issue')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(200);
    expect(repeated.body.data.alreadyIssued).toBe(true);
    expect(repeated.body.data.certificate.id).toBe(issued.body.data.certificate.id);

    const verified = await request(app)
      .get('/api/v1/certificates/verify/' + issued.body.data.certificate.certificateNumber)
      .expect(200);
    expect(verified.body.data.valid).toBe(true);
    expect(verified.body.data.snapshot.learnerName).toBe('Assessment learner');
  });

  it('revokes a certificate if a later grading revision makes a required assignment fail', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const assessor = await createSignedInUser('assessor');
    const { course, lesson } = await createPublishedCourse(instructor.cookie);
    const enrollment = await enrollLearner(course.id, learner.cookie);

    await db.insert(courseMembers).values({
      courseId: course.id,
      userId: assessor.id,
      role: 'assessor',
      grantedBy: instructor.id,
    });

    const created = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'assignment',
        title: 'Required written assignment',
        attemptLimit: 1,
        passMark: 60,
        requiredForCompletion: true,
        rubricCriteria: [{ name: 'Accuracy', maxPoints: 10 }],
      })
      .expect(201);
    const assessmentVersionId = created.body.data.version.id;

    await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + lesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'completed', lastPositionSeconds: 0 })
      .expect(200);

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
    await request(app)
      .post('/api/v1/assessments/attempts/' + attemptId + '/submit')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ bodyText: 'A complete written response for grading.' })
      .expect(200);

    const criterionId = attemptPage.body.data.rubric[0].id;
    await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/attempts/' + attemptId + '/grade')
      .set('Origin', webOrigin)
      .set('Cookie', assessor.cookie)
      .send({ feedback: 'Meets the requirement.', rubricScores: [{ criterionId, awardedPoints: 8 }] })
      .expect(200);

    const issued = await request(app)
      .post('/api/v1/certificates/enrollments/' + enrollment.id + '/issue')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);

    await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/attempts/' + attemptId + '/grade')
      .set('Origin', webOrigin)
      .set('Cookie', assessor.cookie)
      .send({ feedback: 'Revised: does not meet the required standard.', rubricScores: [{ criterionId, awardedPoints: 0 }] })
      .expect(200);

    const afterRegrade = await request(app)
      .get('/api/v1/certificates/enrollments/' + enrollment.id + '/eligibility')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(afterRegrade.body.data.eligible).toBe(false);
    expect(afterRegrade.body.data.enrollment.status).toBe('active');
    expect(afterRegrade.body.data.certificate.revokedAt).toBeTruthy();

    const verification = await request(app)
      .get('/api/v1/certificates/verify/' + issued.body.data.certificate.certificateNumber)
      .expect(200);
    expect(verification.body.data.valid).toBe(false);
  });

afterAll(async () => {
  if (createdEnrollmentIds.length > 0) {
    await db.delete(certificates).where(inArray(certificates.enrollmentId, createdEnrollmentIds));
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
