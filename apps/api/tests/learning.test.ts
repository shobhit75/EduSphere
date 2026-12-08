import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { and, eq, inArray } from 'drizzle-orm';
import { app } from '../src/app.js';
import { closeDatabase, db } from '@edusphere/database/client';
import {
  authSessions, courses, enrollments, lessonPrerequisites, lessonProgress,
  userRoles, users,
} from '@edusphere/database/schema';
import { createSessionToken, hashSessionToken, SESSION_COOKIE_NAME } from '../src/auth/session.js';

const webOrigin = 'http://localhost:3000';
const createdCourseIds: string[] = [];
const createdEnrollmentIds: string[] = [];
const createdUserIds: string[] = [];

async function createSignedInUser(role: 'instructor' | 'learner') {
  const [user] = await db.insert(users).values({
    email: role + '-' + randomUUID() + '@test.edusphere.local',
    displayName: role === 'instructor' ? 'Learning Test Instructor' : 'Learning Test Learner',
    status: 'active',
  }).returning({ id: users.id });
  createdUserIds.push(user.id);
  await db.insert(userRoles).values({ userId: user.id, role });

  const token = createSessionToken();
  await db.insert(authSessions).values({
    userId: user.id,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    userAgent: 'EduSphere learning integration tests',
  });
  return { id: user.id, cookie: SESSION_COOKIE_NAME + '=' + token };
}

async function createPublishedCourse(instructorCookie: string) {
  const courseResponse = await request(app)
    .post('/api/v1/courses')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Learning journey ' + randomUUID().slice(0, 8), description: 'A test course with two lessons.' })
    .expect(201);
  const course = courseResponse.body.data.course;
  createdCourseIds.push(course.id);

  const topicResponse = await request(app)
    .post('/api/v1/courses/' + course.id + '/topics')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Core concepts' })
    .expect(201);
  const topic = topicResponse.body.data.topic;

  const firstLessonResponse = await request(app)
    .post('/api/v1/courses/' + course.id + '/topics/' + topic.id + '/lessons')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Start here', body: 'The first lesson contains the foundational material.', estimatedMinutes: 5 })
    .expect(201);

  const secondLessonResponse = await request(app)
    .post('/api/v1/courses/' + course.id + '/topics/' + topic.id + '/lessons')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({ title: 'Build on the basics', body: 'The second lesson depends on the first.', estimatedMinutes: 7 })
    .expect(201);

  const firstLesson = firstLessonResponse.body.data.lesson;
  const secondLesson = secondLessonResponse.body.data.lesson;
  await request(app)
    .post('/api/v1/courses/' + course.id + '/publish')
    .set('Origin', webOrigin)
    .set('Cookie', instructorCookie)
    .send({})
    .expect(200);

  await db.insert(lessonPrerequisites).values({
    courseVersionId: firstLesson.courseVersionId,
    lessonId: secondLesson.id,
    prerequisiteLessonId: firstLesson.id,
  });

  return { course, firstLesson, secondLesson };
}

describe('learner enrollment, lesson access, and progress', () => {
  it('enrolls idempotently, protects lesson content, enforces prerequisites, and persists completion', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const { course, firstLesson, secondLesson } = await createPublishedCourse(instructor.cookie);

    const enrollResponse = await request(app)
      .post('/api/v1/learning/courses/' + course.id + '/enroll')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const enrollment = enrollResponse.body.data.enrollment;
    createdEnrollmentIds.push(enrollment.id);
    expect(enrollment.status).toBe('active');
    expect(enrollResponse.body.data.alreadyEnrolled).toBe(false);

    const duplicate = await request(app)
      .post('/api/v1/learning/courses/' + course.id + '/enroll')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(200);
    expect(duplicate.body.data.enrollment.id).toBe(enrollment.id);
    expect(duplicate.body.data.alreadyEnrolled).toBe(true);

    const otherLearner = await createSignedInUser('learner');
    await request(app)
      .get('/api/v1/learning/enrollments/' + enrollment.id + '/lessons')
      .set('Cookie', otherLearner.cookie)
      .expect(404);

    const outline = await request(app)
      .get('/api/v1/learning/enrollments/' + enrollment.id + '/lessons')
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(outline.body.data.topics[0].lessons).toHaveLength(2);
    expect(outline.body.data.topics[0].lessons[0].progress.status).toBe('not_started');
    expect(outline.body.data.topics[0].lessons[0].body).toBeUndefined();

    const locked = await request(app)
      .get('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + secondLesson.id)
      .set('Cookie', learner.cookie)
      .expect(409);
    expect(locked.body.error.code).toBe('LESSON_LOCKED');

    const lessonContent = await request(app)
      .get('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + firstLesson.id)
      .set('Cookie', learner.cookie)
      .expect(200);
    expect(lessonContent.body.data.lesson.body).toContain('foundational material');

    const started = await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + firstLesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'in_progress', lastPositionSeconds: 18 })
      .expect(200);
    expect(started.body.data.progress.status).toBe('in_progress');
    expect(started.body.data.progress.lastPositionSeconds).toBe(18);

    const completedFirst = await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + firstLesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'completed', lastPositionSeconds: 25 })
      .expect(200);
    expect(completedFirst.body.data.progress.status).toBe('completed');
    expect(completedFirst.body.data.enrollment.status).toBe('active');

    await request(app)
      .get('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + secondLesson.id)
      .set('Cookie', learner.cookie)
      .expect(200);

    await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollment.id + '/lessons/' + secondLesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'completed', lastPositionSeconds: 0 })
      .expect(200);

    const dashboard = await request(app)
      .get('/api/v1/learning/enrollments')
      .set('Cookie', learner.cookie)
      .expect(200);
    const summary = dashboard.body.data.enrollments.find((item: { id: string }) => item.id === enrollment.id);
    expect(summary.progress).toEqual({ totalLessons: 2, completedLessons: 2, percentage: 100 });
    expect(summary.status).toBe('completed');
    expect(summary.completedAt).toBeTruthy();

    const cannotEnrollWithBadOrigin = await request(app)
      .post('/api/v1/learning/courses/' + course.id + '/enroll')
      .set('Origin', 'https://attacker.example')
      .set('Cookie', otherLearner.cookie)
      .send({})
      .expect(403);
    expect(cannotEnrollWithBadOrigin.body.error.code).toBe('UNTRUSTED_ORIGIN');
  });

  it('rejects anonymous enrollment and prevents access to another course lesson', async () => {
    const instructor = await createSignedInUser('instructor');
    const learner = await createSignedInUser('learner');
    const enrolledCourse = await createPublishedCourse(instructor.cookie);
    const enrollResponse = await request(app)
      .post('/api/v1/learning/courses/' + enrolledCourse.course.id + '/enroll')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({})
      .expect(201);
    const enrollmentId = enrollResponse.body.data.enrollment.id;
    createdEnrollmentIds.push(enrollmentId);

    const otherCourse = await createPublishedCourse(instructor.cookie);
    await request(app)
      .get('/api/v1/learning/enrollments/' + enrollmentId + '/lessons/' + otherCourse.secondLesson.id)
      .set('Cookie', learner.cookie)
      .expect(404);
    await request(app)
      .patch('/api/v1/learning/enrollments/' + enrollmentId + '/lessons/' + otherCourse.secondLesson.id + '/progress')
      .set('Origin', webOrigin)
      .set('Cookie', learner.cookie)
      .send({ status: 'completed', lastPositionSeconds: 0 })
      .expect(404);

    await request(app)
      .post('/api/v1/learning/courses/' + otherCourse.course.id + '/enroll')
      .set('Origin', webOrigin)
      .send({})
      .expect(401);
  });
});

afterAll(async () => {
  if (createdEnrollmentIds.length > 0) {
    await db.delete(lessonProgress).where(inArray(lessonProgress.enrollmentId, createdEnrollmentIds));
    await db.delete(enrollments).where(inArray(enrollments.id, createdEnrollmentIds));
  }
  if (createdCourseIds.length > 0) await db.delete(courses).where(inArray(courses.id, createdCourseIds));
  if (createdUserIds.length > 0) await db.delete(users).where(inArray(users.id, createdUserIds));
  await closeDatabase();
});
