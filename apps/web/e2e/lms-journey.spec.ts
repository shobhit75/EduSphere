import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const execFileAsync = promisify(execFile);
const demoPassword = process.env.EDUSPHERE_DEMO_PASSWORD;

async function signIn(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(demoPassword ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function openJourneyAndSignIn(
  page: Page,
  journeyTitle: RegExp,
  email: string,
  destination: RegExp,
): Promise<void> {
  await page.goto('/');
  await page.getByRole('link', { name: journeyTitle }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await signIn(page, email);
  await expect(page).toHaveURL(destination);
}

async function refreshLocalAssessorAssignments(): Promise<void> {
  if (!demoPassword) {
    throw new Error('EDUSPHERE_DEMO_PASSWORD must be set for the browser journey test.');
  }

  const normalizedWorkingDirectory = process.cwd().replace(/\\/g, '/');
  const workingDirectory = normalizedWorkingDirectory.endsWith('/apps/web')
    ? resolve(process.cwd(), '../..')
    : process.cwd();
  const provisioner = resolve(workingDirectory, 'apps/api/dist/auth/provision-demo-accounts.js');

  await execFileAsync(process.execPath, [provisioner], {
    cwd: workingDirectory,
    env: process.env,
  });
}

test('homepage links lead through course creation, enrollment, learning, grading, and certificate verification', async ({ browser }) => {
  test.skip(!demoPassword, 'Set EDUSPHERE_DEMO_PASSWORD to run the multi-role browser journey.');

  const stamp = Date.now();
  const courseTitle = 'Browser verified course ' + stamp;
  const topicTitle = 'Browser workflow topic';
  const lessonTitle = 'Browser workflow lesson';
  const quizTitle = 'Required browser quiz ' + stamp;
  const assignmentTitle = 'Required browser assignment ' + stamp;

  const instructor = await browser.newPage();
  const learner = await browser.newPage();
  const assessor = await browser.newPage();

  try {
    // Step 1: choose the instructor workflow while signed out and return to it after login.
    await openJourneyAndSignIn(
      instructor,
      /Create and publish a course/i,
      'instructor@edusphere.local',
      /\/instructor\/courses$/,
    );

    const createCourseForm = instructor.locator('form.studio-create-form');
    await createCourseForm.getByLabel('Course title').fill(courseTitle);
    await createCourseForm.getByLabel('Description').fill('Course created through the real browser workflow.');
    await createCourseForm.getByRole('button', { name: /Create draft course/ }).click();
    await expect(instructor.getByRole('heading', { name: courseTitle })).toBeVisible();

    const topicForm = instructor.locator('form.studio-topic-form');
    await topicForm.getByLabel('Topic title').fill(topicTitle);
    await topicForm.getByLabel('Description').fill('Created by the automated browser acceptance test.');
    await topicForm.getByRole('button', { name: 'Add topic' }).click();
    await expect(instructor.getByRole('heading', { name: topicTitle })).toBeVisible();

    const lessonForm = instructor.locator('form.studio-lesson-form');
    await lessonForm.getByLabel('Lesson title').fill(lessonTitle);
    await lessonForm.getByLabel('Summary').fill('A real course lesson created in the browser.');
    await lessonForm.getByLabel('Lesson content').fill(
      'Learners read this lesson, record progress, then complete the required quiz and written assignment.',
    );
    await lessonForm.getByRole('button', { name: new RegExp('Add lesson to ' + topicTitle) }).click();
    await expect(instructor.getByText(lessonTitle, { exact: true })).toBeVisible();

    await instructor.getByRole('button', { name: /Publish course/ }).click();
    await expect(instructor.getByText(/Published and visible in the learner catalog/)).toBeVisible();
    await instructor.getByRole('link', { name: /Manage quizzes and assignments/ }).click();

    const assessmentForm = instructor.locator('form.assessment-form');
    await assessmentForm.getByLabel('Assessment type').selectOption('quiz');
    await assessmentForm.getByLabel('Title').fill(quizTitle);
    await assessmentForm.getByLabel('Instructions').fill('Choose the statement that accurately describes the lesson.');
    await assessmentForm.getByLabel('Required to complete the course').check();
    await assessmentForm.getByLabel('Question prompt').fill(
      'What should a learner do with the information in this course?',
    );
    await assessmentForm.getByLabel('Option A').fill(
      'Read it, understand it, and use evidence in decisions.',
    );
    await assessmentForm.getByLabel('Option B').fill('Memorize words without understanding them.');
    await assessmentForm.getByLabel('Option C').fill('Ignore the information and guess.');
    await assessmentForm.getByRole('button', { name: /Publish assessment version 1/ }).click();
    await expect(instructor.locator('.assessment-list-item').filter({ hasText: quizTitle })).toBeVisible();

    await assessmentForm.getByLabel('Assessment type').selectOption('assignment');
    await assessmentForm.getByLabel('Title').fill(assignmentTitle);
    await assessmentForm.getByLabel('Instructions').fill(
      'Explain how you would use evidence to make a sound decision.',
    );
    await assessmentForm.getByLabel('Required to complete the course').check();
    await assessmentForm.getByRole('button', { name: /Publish assessment version 1/ }).click();
    await expect(instructor.locator('.assessment-list-item').filter({ hasText: assignmentTitle })).toBeVisible();

    // Refresh the local assessor's course memberships for the newly created course.
    await refreshLocalAssessorAssignments();

    // Step 2: enter the catalog through the homepage journey.
    await learner.goto('/');
    await learner.getByRole('link', { name: /Discover and enroll/i }).click();
    await expect(learner).toHaveURL(/\/catalog$/);
    await learner.getByRole('link', { name: new RegExp(courseTitle) }).click();
    await expect(learner.getByRole('heading', { name: courseTitle })).toBeVisible();

    // The first enrollment attempt proves the app gives the intended sign-in return path.
    await learner.getByRole('button', { name: /Enroll and start learning/ }).click();
    const enrollmentAlert = learner.locator('p[role="alert"]').filter({ hasText: /Sign in is required/i });
    await expect(enrollmentAlert).toBeVisible();
    await enrollmentAlert.getByRole('link', { name: 'Sign in' }).click();
    await expect(learner).toHaveURL(/\/login\?next=/);
    await signIn(learner, 'learner@edusphere.local');
    await expect(learner).toHaveURL(new RegExp('/catalog/' + '[^/]+$'));

    await learner.getByRole('button', { name: /Enroll and start learning/ }).click();
    await expect(learner.getByRole('heading', { name: courseTitle })).toBeVisible();
    await expect(learner.getByRole('heading', { name: lessonTitle })).toBeVisible();

    const courseRoomPath = new URL(learner.url()).pathname;
    expect(courseRoomPath).toMatch(/^\/learn\/[0-9a-f-]+$/i);

    // Step 3: lesson progress is persisted through the learner interface.
    await learner.getByRole('button', { name: 'Mark lesson complete' }).click();
    await expect(learner.getByText('Lesson completed. Your progress is saved.')).toBeVisible();

    // Step 4: the learner completes the quiz and submits a written assignment.
    const quizCard = learner.locator('.learning-assessment-card').filter({ hasText: quizTitle });
    await expect(quizCard).toBeVisible();
    await quizCard.getByRole('button', { name: /Start assessment/ }).click();
    await expect(learner.getByRole('heading', { name: quizTitle })).toBeVisible();
    await learner.locator('.assessment-answer-option input').first().check();
    await learner.getByRole('button', { name: /Submit quiz for automatic grading/ }).click();
    await expect(learner.getByRole('heading', { name: 'Passed' })).toBeVisible();
    await learner.getByRole('link', { name: /Return to course room/ }).click();

    const assignmentCard = learner.locator('.learning-assessment-card').filter({ hasText: assignmentTitle });
    await expect(assignmentCard).toBeVisible();
    await assignmentCard.getByRole('button', { name: /Start assessment/ }).click();
    await expect(learner.getByRole('heading', { name: assignmentTitle })).toBeVisible();
    await learner.getByLabel('Your written work').fill(
      'I would identify the question, examine reliable evidence, compare possible explanations, and justify the decision with the strongest available information.',
    );
    await learner.getByRole('button', { name: /Submit assignment/ }).click();
    await expect(learner.getByRole('heading', { name: 'Submitted for review' })).toBeVisible();
    await learner.getByRole('link', { name: /Return to course room/ }).click();

    // Step 5: the assigned assessor reviews and grades the learner's submission.
    await openJourneyAndSignIn(
      assessor,
      /Grade and give feedback/i,
      'assessor@edusphere.local',
      /\/assessor$/,
    );
    await assessor.getByRole('link', { name: new RegExp(courseTitle) }).click();
    const queueItem = assessor.getByRole('button', { name: new RegExp(assignmentTitle) });
    await expect(queueItem).toBeVisible();
    await queueItem.click();
    await expect(assessor.getByText(/Submitted work/)).toBeVisible();

    const awardedPoints = assessor.getByLabel('Points awarded');
    await expect(awardedPoints).toHaveCount(2);
    await awardedPoints.nth(0).fill('5');
    await awardedPoints.nth(1).fill('5');
    await assessor.getByLabel('Overall feedback').fill(
      'Clear reasoning, relevant evidence, and a well-supported conclusion.',
    );
    await assessor.getByRole('button', { name: /Submit grade and feedback/ }).click();
    await expect(assessor.getByRole('status')).toContainText('Grade and feedback saved');

    // Step 6: the learner becomes eligible and verifies the issued certificate.
    await learner.goto(courseRoomPath);
    await expect(learner.getByRole('heading', { name: 'Course requirements met' })).toBeVisible();
    await learner.getByRole('button', { name: /Issue my course certificate/ }).click();
    await expect(learner.getByRole('status')).toContainText('Your course certificate has been issued');
    await learner.getByRole('link', { name: /Verify certificate/ }).click();
    await expect(learner.getByText('Valid certificate')).toBeVisible();
    await expect(learner.getByRole('heading', { name: courseTitle })).toBeVisible();
  } finally {
    await Promise.all([instructor.close(), learner.close(), assessor.close()]);
  }
});
