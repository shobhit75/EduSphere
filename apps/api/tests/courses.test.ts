import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { inArray } from 'drizzle-orm';
import { app } from '../src/app.js';
import { closeDatabase, db } from '@edusphere/database/client';
import { authSessions, courses, userRoles, users } from '@edusphere/database/schema';
import { createSessionToken, hashSessionToken, SESSION_COOKIE_NAME } from '../src/auth/session.js';

const webOrigin = 'http://localhost:3000';
const createdCourseIds: string[] = [];
const createdUserIds: string[] = [];

async function createSignedInUser(role: 'instructor' | 'learner') {
  const [user] = await db.insert(users).values({
    email: role + '-' + randomUUID() + '@test.edusphere.local',
    displayName: role === 'instructor' ? 'Integration Instructor' : 'Integration Learner',
    status: 'active',
  }).returning({ id: users.id });

  createdUserIds.push(user.id);
  await db.insert(userRoles).values({ userId: user.id, role });

  const token = createSessionToken();
  await db.insert(authSessions).values({
    userId: user.id,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    userAgent: 'EduSphere course integration tests',
  });

  return { cookie: SESSION_COOKIE_NAME + '=' + token };
}

describe('course authoring and published catalog', () => {
  it('requires an instructor role to create a course', async () => {
    const learner = await createSignedInUser('learner');
    const response = await request(app)
      .post('/api/v1/courses')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ title: 'Learner-created course', role: 'instructor' })
      .expect(403);

    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('creates a private course with its first draft version', async () => {
    const instructor = await createSignedInUser('instructor');
    const response = await request(app)
      .post('/api/v1/courses')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        title: 'Foundations of Data Literacy',
        description: 'A course created by the instructor integration test.',
      })
      .expect(201);

    const course = response.body.data.course;
    expect(course.slug).toContain('foundations-of-data-literacy-');
    expect(course.visibility).toBe('private');
    expect(course.version.title).toBe('Foundations of Data Literacy');
    expect(course.version.status).toBe('draft');
    expect(course.version.versionNumber).toBe(1);
    createdCourseIds.push(course.id);

    const catalog = await request(app).get('/api/v1/courses/catalog').expect(200);
    expect(catalog.body.data.courses.some((item: { id: string }) => item.id === course.id)).toBe(false);
  });

  it('requires lesson content before publishing and exposes a published course', async () => {
    const instructor = await createSignedInUser('instructor');
    const courseResponse = await request(app)
      .post('/api/v1/courses')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Publish validation course' })
      .expect(201);

    const course = courseResponse.body.data.course;
    createdCourseIds.push(course.id);

    const topicResponse = await request(app)
      .post('/api/v1/courses/' + course.id + '/topics')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Getting started' })
      .expect(201);
    const topic = topicResponse.body.data.topic;
    expect(topic.position).toBe(1);

    const publishWithoutLesson = await request(app)
      .post('/api/v1/courses/' + course.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(400);
    expect(publishWithoutLesson.body.error.code).toBe('LESSONS_REQUIRED');

    const lessonResponse = await request(app)
      .post('/api/v1/courses/' + course.id + '/topics/' + topic.id + '/lessons')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        title: 'What is data literacy?',
        summary: 'A first introduction.',
        body: 'Data literacy is the ability to read, understand, evaluate, and communicate with data.',
        estimatedMinutes: 8,
      })
      .expect(201);
    expect(lessonResponse.body.data.lesson.position).toBe(1);
    expect(lessonResponse.body.data.lesson.contentType).toBe('text');

    const publishResponse = await request(app)
      .post('/api/v1/courses/' + course.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);
    expect(publishResponse.body.data.course.visibility).toBe('public');
    expect(publishResponse.body.data.version.status).toBe('published');
    expect(publishResponse.body.data.version.publishedAt).toBeTruthy();

    const catalog = await request(app).get('/api/v1/courses/catalog').expect(200);
    const published = catalog.body.data.courses.find((item: { id: string }) => item.id === course.id);
    expect(published).toBeTruthy();
    expect(published.title).toBe('Publish validation course');

    const detail = await request(app).get('/api/v1/courses/catalog/' + course.slug).expect(200);
    expect(detail.body.data.course.title).toBe('Publish validation course');
    expect(detail.body.data.topics[0].lessons[0].title).toBe('What is data literacy?');
    expect(detail.body.data.topics[0].lessons[0].body).toBeUndefined();
    expect(detail.body.data.topics[0].lessons[0].contentUrl).toBeUndefined();
  });


  it('creates and edits a new draft without mutating the previously published version', async () => {
    const instructor = await createSignedInUser('instructor');
    const courseResponse = await request(app)
      .post('/api/v1/courses')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Versioned course', description: 'First version description' })
      .expect(201);
    const course = courseResponse.body.data.course;
    createdCourseIds.push(course.id);

    const topicResponse = await request(app)
      .post('/api/v1/courses/' + course.id + '/topics')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Original topic', description: '' })
      .expect(201);
    const topic = topicResponse.body.data.topic;

    await request(app)
      .post('/api/v1/courses/' + course.id + '/topics/' + topic.id + '/lessons')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        title: 'Original lesson',
        summary: '',
        body: 'Original lesson text.',
        contentType: 'text',
        contentUrl: null,
        estimatedMinutes: 5,
      })
      .expect(201);

    const firstPublish = await request(app)
      .post('/api/v1/courses/' + course.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);
    const firstVersionId = firstPublish.body.data.version.id;

    const originalQuiz = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'quiz',
        title: 'Version one quiz',
        instructions: 'Keep this quiz with course version one.',
        attemptLimit: 2,
        passMark: 60,
        requiredForCompletion: true,
        questions: [{
          questionType: 'single_choice',
          prompt: 'Which version owns this attempt?',
          points: 1,
          options: [
            { text: 'Version one', isCorrect: true },
            { text: 'Version two', isCorrect: false },
          ],
        }],
      })
      .expect(201);
    expect(originalQuiz.body.data.version.isPublished).toBe(true);

    const draftResponse = await request(app)
      .post('/api/v1/courses/' + course.id + '/draft')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(201);
    expect(draftResponse.body.data.version.versionNumber).toBe(2);
    expect(draftResponse.body.data.version.status).toBe('draft');

    const draftAssessments = await request(app)
      .get('/api/v1/assessments/courses/' + course.id)
      .set('Cookie', instructor.cookie)
      .expect(200);
    const copiedQuiz = draftAssessments.body.data.assessments.find((item: { title: string }) => item.title === 'Version one quiz');
    expect(copiedQuiz).toBeTruthy();
    expect(copiedQuiz.isPublished).toBe(false);
    expect(copiedQuiz.draftVersion).toBeTruthy();
    await request(app)
      .get('/api/v1/assessments/courses/' + course.id + '/' + copiedQuiz.id + '/versions/' + copiedQuiz.draftVersion.id)
      .set('Cookie', instructor.cookie)
      .expect(200);

    const draftAssignment = await request(app)
      .post('/api/v1/assessments/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        kind: 'assignment',
        title: 'Version two assignment',
        instructions: 'This assessment is being authored in the editable draft.',
        attemptLimit: 2,
        passMark: 60,
        requiredForCompletion: false,
        rubricCriteria: [{ name: 'Reasoning', description: '', maxPoints: 5 }],
      })
      .expect(201);
    expect(draftAssignment.body.data.version.isPublished).toBe(false);

    const allDraftAssessments = await request(app)
      .get('/api/v1/assessments/courses/' + course.id)
      .set('Cookie', instructor.cookie)
      .expect(200);
    expect(allDraftAssessments.body.data.assessments).toHaveLength(2);

    await request(app)
      .post('/api/v1/courses/' + course.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(409);

    await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/' + copiedQuiz.id + '/versions/' + copiedQuiz.draftVersion.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);
    await request(app)
      .post('/api/v1/assessments/courses/' + course.id + '/' + draftAssignment.body.data.assessment.id + '/versions/' + draftAssignment.body.data.version.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);

    const studioResponse = await request(app)
      .get('/api/v1/courses/' + course.id + '/studio')
      .set('Cookie', instructor.cookie)
      .expect(200);
    const clonedTopic = studioResponse.body.data.topics[0];
    const clonedLesson = clonedTopic.lessons[0];
    expect(clonedTopic.title).toBe('Original topic');
    expect(clonedLesson.title).toBe('Original lesson');

    await request(app)
      .patch('/api/v1/courses/' + course.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Versioned course — revised', description: 'Second version description' })
      .expect(200);
    await request(app)
      .patch('/api/v1/courses/' + course.id + '/topics/' + clonedTopic.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Revised topic', description: 'Revised topic notes' })
      .expect(200);
    await request(app)
      .patch('/api/v1/courses/' + course.id + '/topics/' + clonedTopic.id + '/lessons/' + clonedLesson.id)
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({
        title: 'Revised lesson',
        summary: 'Revised summary',
        body: 'Revised lesson text.',
        contentType: 'text',
        contentUrl: null,
        estimatedMinutes: 7,
      })
      .expect(200);

    const unchangedCatalog = await request(app)
      .get('/api/v1/courses/catalog/' + course.slug)
      .expect(200);
    expect(unchangedCatalog.body.data.course.title).toBe('Versioned course');
    expect(unchangedCatalog.body.data.course.versionNumber).toBe(1);
    expect(unchangedCatalog.body.data.topics[0].lessons[0].title).toBe('Original lesson');

    await request(app)
      .post('/api/v1/courses/' + course.id + '/publish')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({})
      .expect(200);
    const revisedCatalog = await request(app)
      .get('/api/v1/courses/catalog/' + course.slug)
      .expect(200);
    expect(revisedCatalog.body.data.course.title).toBe('Versioned course — revised');
    expect(revisedCatalog.body.data.course.versionNumber).toBe(2);
    expect(revisedCatalog.body.data.topics[0].title).toBe('Revised topic');
    expect(revisedCatalog.body.data.topics[0].lessons[0].title).toBe('Revised lesson');
    expect(firstVersionId).not.toBe(draftResponse.body.data.version.id);
  });

  it('rejects course edits from an instructor without course membership', async () => {
    const instructor = await createSignedInUser('instructor');
    const otherInstructor = await createSignedInUser('instructor');
    const courseResponse = await request(app)
      .post('/api/v1/courses')
      .set('Origin', webOrigin)
      .set('Cookie', instructor.cookie)
      .send({ title: 'Private authoring boundary course' })
      .expect(201);

    const courseId = courseResponse.body.data.course.id;
    createdCourseIds.push(courseId);
    const response = await request(app)
      .post('/api/v1/courses/' + courseId + '/topics')
      .set('Origin', webOrigin)
      .set('Cookie', otherInstructor.cookie)
      .send({ title: 'Unauthorized topic' })
      .expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects course writes from an untrusted origin', async () => {
    const instructor = await createSignedInUser('instructor');
    const response = await request(app)
      .post('/api/v1/courses')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', instructor.cookie)
      .send({ title: 'Untrusted course request' })
      .expect(403);
    expect(response.body.error.code).toBe('UNTRUSTED_ORIGIN');
  });
});

afterAll(async () => {
  if (createdCourseIds.length > 0) await db.delete(courses).where(inArray(courses.id, createdCourseIds));
  if (createdUserIds.length > 0) await db.delete(users).where(inArray(users.id, createdUserIds));
  await closeDatabase();
});
