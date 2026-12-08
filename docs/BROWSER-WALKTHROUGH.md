# EduSphere multi-role browser walkthrough

This walkthrough uses synthetic local accounts and persisted PostgreSQL records. It is a manual browser acceptance test; a passing CI build or API test does not replace these browser checks.

## 1. Prepare the local environment

Use the repository root in PowerShell:

```powershell
Copy-Item .env.example .env
```

Open `.env` and set a unique local PostgreSQL password plus a local-only demo password of 12–128 characters:

```dotenv
EDUSPHERE_DEMO_PASSWORD=choose-a-long-local-only-passphrase
```

Do not reuse a production, email, or personal account password. The provisioner refuses `NODE_ENV=production` and refuses database hosts other than `localhost`, `127.0.0.1`, or `::1`.

Then run:

```powershell
docker compose up -d
npm ci
npm run db:migrate
npm run db:seed
npm run demo:accounts
npm run dev
```

Open three separate browser profiles (or one regular window and two private profiles). Each role uses its own session cookie.

| Role | Sign-in email | Password |
| --- | --- | --- |
| Instructor | `instructor@edusphere.local` | Value of `EDUSPHERE_DEMO_PASSWORD` |
| Learner | `learner@edusphere.local` | Value of `EDUSPHERE_DEMO_PASSWORD` |
| Assessor | `assessor@edusphere.local` | Value of `EDUSPHERE_DEMO_PASSWORD` |

These are local synthetic accounts, not production identities. Public registration continues to grant only the learner role.

## 2. Instructor: create and publish

In the instructor browser profile:

1. Sign in at `http://localhost:3000/login`.
2. Open `/instructor/courses`.
3. Create a course, then add at least one topic and one lesson with text content.
4. Publish the course. Confirm it appears in the published catalog.
5. Open the course's assessment management screen.
6. Create a required-for-completion quiz with at least one single-choice question and a required-for-completion assignment with at least one rubric criterion. Publish both.

The course and assessment IDs should be supplied by the application from the records it just created. Do not paste invented IDs into routes.

## 3. Refresh local assessor membership

After the instructor has created the course, run this again from the repository root:

```powershell
npm run demo:accounts
```

This grants the local demo assessor membership to active courses owned by the demo instructor. It does not grant access to courses owned by other users.

## 4. Learner: enroll, study, attempt and submit

In the learner browser profile:

1. Sign in and open `/catalog`.
2. Open the course the instructor published, then select **Enroll and start learning**.
3. Confirm the app opens the learner's course room using the enrollment ID returned by the API.
4. Open every lesson and mark it complete. Confirm the progress percentage changes and remains after a refresh.
5. Start the required quiz, select the correct answer, submit it, and confirm the result is marked passed.
6. Start the required assignment, enter a written response, and submit it. Confirm it shows **Awaiting grading**.

## 5. Assessor: review and grade

In the assessor browser profile:

1. Sign in and open `/assessor`.
2. Confirm the instructor's course is listed.
3. Open its review queue and select the learner's assignment submission.
4. Award enough rubric points to meet the pass mark, add overall feedback, and submit the grade.
5. Confirm the queue and submission state refresh to **graded**.

An assessor who is not assigned to the course must not be able to load its submission queue or grade a submission.

## 6. Learner: verify completion and certificate

Return to the learner browser profile and refresh the course room:

1. Confirm every lesson is complete and both required assessments are passed.
2. Confirm the completion panel says the course requirements are met.
3. Issue the certificate.
4. Open **Verify certificate** and confirm the public verification page reports it as valid.

## Acceptance checklist

- [ ] Instructor account signs in and only sees instructor course tools.
- [ ] Course draft, topic, lesson, publication, and catalog record persist after refresh.
- [ ] Learner account can enroll and gets a real enrollment ID without entering one.
- [ ] Lesson completion persists and the progress percentage updates.
- [ ] Quiz attempt is graded by the API and the pass result persists.
- [ ] Assignment submission appears in the assigned assessor's queue.
- [ ] Assessor feedback and rubric scores persist and appear to the learner.
- [ ] Certificate eligibility is based on saved lesson and assessment outcomes.
- [ ] Issued certificate opens a verification page and verifies as valid.
- [ ] An unassigned assessor and a learner cannot access protected assessor workflows.

## Troubleshooting

- If a seeded account cannot sign in, check that `EDUSPHERE_DEMO_PASSWORD` is set in the repository-root `.env`, then run `npm run demo:accounts` again.
- If the assessor dashboard has no course, re-run `npm run demo:accounts` after the instructor creates and publishes the course.
- If a role appears to change unexpectedly, use separate browser profiles so each role has an independent session cookie.
- The browser walkthrough has not been run merely because CI is green. Record each acceptance item only after observing it in the browser.
