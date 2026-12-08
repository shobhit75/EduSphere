# Course authoring, version editing, and media

## Instructor workflow

1. An authenticated instructor, course author, or administrator creates a private course and its first draft version.
2. The course manager adds and edits course details, topics, and lessons in the draft.
3. A lesson may contain text, an uploaded video, an uploaded PDF, or an external resource URL.
4. Publishing validates the outline and lesson content, requires every assessment in that version to have a published assessment version, then makes that course version available in the learner catalog.
5. A published version is immutable. To change it, the instructor creates a new editable draft.
6. The new draft copies the previous published outline, lesson materials, assessment configuration, quiz questions/options, and grading rubric. Learners already enrolled in the old version remain on it; new enrollments use the latest published version.

The instructor UI is at `/instructor/courses`. The learner catalog is at `/catalog`, and the enrolled lesson player is at `/learn/:enrollmentId`.

## API routes

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/courses/catalog` | Public | List public courses with a published version |
| GET | `/api/v1/courses/catalog/:slug` | Public | Return public metadata, topic names, and lesson summaries |
| GET | `/api/v1/courses/mine` | Course author | List owned or explicitly assigned courses |
| POST | `/api/v1/courses` | Course author | Create a private course and version-1 draft |
| GET | `/api/v1/courses/:courseId/studio` | Course manager | Read the latest course version and its topics/lessons |
| POST | `/api/v1/courses/:courseId/draft` | Course manager | Copy the latest published version into a new draft |
| PATCH | `/api/v1/courses/:courseId` | Course manager | Edit draft title and description |
| POST | `/api/v1/courses/:courseId/topics` | Course manager | Add a topic to the draft |
| PATCH | `/api/v1/courses/:courseId/topics/:topicId` | Course manager | Edit a draft topic |
| POST | `/api/v1/courses/:courseId/topics/:topicId/lessons` | Course manager | Add a text, video, PDF, or external lesson |
| PATCH | `/api/v1/courses/:courseId/topics/:topicId/lessons/:lessonId` | Course manager | Edit lesson fields or replace its material |
| POST | `/api/v1/courses/:courseId/media/upload-url` | Course manager | Create a short-lived, signed direct-upload URL |
| POST | `/api/v1/courses/:courseId/publish` | Course manager | Validate and publish the current draft |

All write routes require a trusted EduSphere web origin. Course ownership and membership are checked server-side.

## Video and PDF uploads

Uploads go directly from the instructor's browser to an S3-compatible object store. The API creates a time-limited signed PUT URL; the file itself does not pass through the Express process. This avoids buffering large video files in the API container.

Supported media:
- PDF: `application/pdf`, maximum 50 MB.
- Video: MP4, WebM, or QuickTime/MOV, maximum 500 MB.

Set these variables in the **API service** and the public web origin:

```dotenv
MEDIA_STORAGE_ENDPOINT=https://YOUR_ACCOUNT_ID.r2.cloudflarestorage.com
MEDIA_STORAGE_REGION=auto
MEDIA_STORAGE_BUCKET=edusphere-course-media
MEDIA_STORAGE_ACCESS_KEY_ID=YOUR_ACCESS_KEY_ID
MEDIA_STORAGE_SECRET_ACCESS_KEY=YOUR_SECRET_ACCESS_KEY
MEDIA_PUBLIC_BASE_URL=https://media.example.com
WEB_ORIGIN=https://your-edusphere-web.example
```

The implementation uses S3 Signature Version 4 and is compatible with Cloudflare R2, AWS S3, and compatible object stores. The bucket must already exist. `MEDIA_PUBLIC_BASE_URL` must serve the uploaded objects to enrolled learners (for example, through an R2 custom domain or a CDN); keep the access key and secret key on the API only.

For browser uploads, configure bucket CORS to allow `PUT` from the EduSphere web origin and allow the `Content-Type` request header. Add the local origin `http://localhost:3000` only when developing locally. Video playback requires the storage/CDN endpoint to support byte-range requests. PDF embedding works best when responses use an inline content disposition.

If storage variables are not configured, the instructor studio remains usable for text/external lessons and the upload endpoint returns a clear `MEDIA_STORAGE_NOT_CONFIGURED` response. It does not silently pretend that a file was uploaded.

## Content and versioning rules

- Text lessons require a non-empty text body.
- Video and PDF lessons require an uploaded resource URL.
- External lessons require an HTTP or HTTPS URL.
- Estimated lesson duration, when supplied, must be between 1 and 1,440 minutes.
- Only the current draft is editable. Published versions and the learner progress records attached to them are preserved.
- A course with assessments cannot be published until each assessment has at least one published assessment version in that course version. This prevents required quizzes or assignments from silently disappearing from learner completion rules.
- Starting a second edit while a draft already exists reopens that draft rather than creating duplicate drafts.
- The draft-copy operation copies the latest assessment configuration, quiz questions/options, and assignment rubric criteria as editable assessment drafts. Those cloned assessment drafts must be opened and published from the course assessment screen before the course version can be published. The assessment authoring screen opens the current course draft (not the previous published course version), and new assessments created while the course is a draft are kept unpublished until the course version and its assessments are released. Attempts, submissions, and grades remain tied to the version on which they were created.

## Verification

The course integration suite covers role restrictions, trusted-origin enforcement, course creation, publishing validation, public catalog visibility, draft cloning, course/topic/lesson editing, assessment cloning, and assessment creation inside a new course draft. A versioning regression test now exercises publishing version 1, creating version 2, editing the copied course/topic/lesson, and confirming that public version 1 is unchanged until version 2 is published. A live object-store upload and playback still require credentials, bucket CORS, public delivery, and a real browser check.
