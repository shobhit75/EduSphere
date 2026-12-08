import {
  boolean, check, foreignKey, index, integer, jsonb, numeric, pgEnum,
  pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const appRoleEnum = pgEnum('app_role', ['learner', 'instructor', 'course_author', 'assessor', 'administrator']);
export const userStatusEnum = pgEnum('user_status', ['active', 'suspended', 'invited']);
export const courseVisibilityEnum = pgEnum('course_visibility', ['private', 'public', 'unlisted']);
export const courseVersionStatusEnum = pgEnum('course_version_status', ['draft', 'published', 'archived']);
export const courseMemberRoleEnum = pgEnum('course_member_role', ['instructor', 'course_author', 'assessor']);
export const lessonContentTypeEnum = pgEnum('lesson_content_type', ['text', 'video', 'file', 'external']);
export const enrollmentStatusEnum = pgEnum('enrollment_status', ['active', 'completed', 'cancelled', 'expired']);
export const progressStatusEnum = pgEnum('progress_status', ['not_started', 'in_progress', 'completed']);
export const assessmentKindEnum = pgEnum('assessment_kind', ['quiz', 'assignment']);
export const questionTypeEnum = pgEnum('question_type', ['single_choice', 'multiple_choice', 'short_text', 'long_text']);
export const attemptStatusEnum = pgEnum('attempt_status', ['in_progress', 'submitted', 'graded', 'voided']);
export const submissionStatusEnum = pgEnum('submission_status', ['submitted', 'under_review', 'graded', 'returned']);
export const notificationChannelEnum = pgEnum('notification_channel', ['in_app', 'email']);
export const notificationStatusEnum = pgEnum('notification_status', ['pending', 'sent', 'failed', 'read']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 320 }).notNull(),
  displayName: varchar('display_name', { length: 120 }).notNull(),
  passwordHash: text('password_hash'),
  oidcIssuer: text('oidc_issuer'),
  oidcSubject: text('oidc_subject'),
  status: userStatusEnum('status').notNull().default('active'),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex('users_email_lower_uq').on(sql`lower(${table.email})`),
  uniqueIndex('users_oidc_identity_uq').on(table.oidcIssuer, table.oidcSubject).where(sql`${table.oidcIssuer} IS NOT NULL AND ${table.oidcSubject} IS NOT NULL`),
  check('users_oidc_identity_pair_ck', sql`(${table.oidcIssuer} IS NULL) = (${table.oidcSubject} IS NULL)`),
  index('users_status_idx').on(table.status),
]);

export const userRoles = pgTable('user_roles', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: appRoleEnum('role').notNull(),
  assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
}, (table) => [
  primaryKey({ columns: [table.userId, table.role] }),
  index('user_roles_role_idx').on(table.role),
]);

export const authSessions = pgTable('auth_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 128 }).notNull(),
  userAgent: text('user_agent'),
  ipAddress: varchar('ip_address', { length: 64 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex('auth_sessions_token_hash_uq').on(table.tokenHash),
  index('auth_sessions_user_expiry_idx').on(table.userId, table.expiresAt),
]);

export const courses = pgTable('courses', {
  id: uuid('id').defaultRandom().primaryKey(),
  slug: varchar('slug', { length: 180 }).notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  visibility: courseVisibilityEnum('visibility').notNull().default('private'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('courses_slug_lower_uq').on(sql`lower(${table.slug})`),
  uniqueIndex('courses_id_owner_uq').on(table.id, table.ownerId),
  index('courses_owner_updated_idx').on(table.ownerId, table.updatedAt),
  index('courses_visibility_idx').on(table.visibility),
]);

export const courseMembers = pgTable('course_members', {
  courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: courseMemberRoleEnum('role').notNull(),
  grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (table) => [
  primaryKey({ columns: [table.courseId, table.userId, table.role] }),
  index('course_members_user_role_idx').on(table.userId, table.role),
]);

export const courseVersions = pgTable('course_versions', {
  id: uuid('id').defaultRandom().primaryKey(),
  courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
  versionNumber: integer('version_number').notNull(),
  title: varchar('title', { length: 220 }).notNull(),
  description: text('description'),
  status: courseVersionStatusEnum('status').notNull().default('draft'),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex('course_versions_course_number_uq').on(table.courseId, table.versionNumber),
  check('course_versions_number_positive_ck', sql`${table.versionNumber} > 0`),
  uniqueIndex('course_versions_id_course_uq').on(table.id, table.courseId),
  index('course_versions_status_idx').on(table.status),
]);

export const topics = pgTable('topics', {
  id: uuid('id').defaultRandom().primaryKey(),
  courseVersionId: uuid('course_version_id').notNull().references(() => courseVersions.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 220 }).notNull(),
  description: text('description'),
  position: integer('position').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex('topics_version_position_uq').on(table.courseVersionId, table.position),
  uniqueIndex('topics_id_version_uq').on(table.id, table.courseVersionId),
  check('topics_position_positive_ck', sql`${table.position} > 0`),
]);

export const lessons = pgTable('lessons', {
  id: uuid('id').defaultRandom().primaryKey(),
  courseVersionId: uuid('course_version_id').notNull(),
  topicId: uuid('topic_id').notNull(),
  title: varchar('title', { length: 220 }).notNull(),
  summary: text('summary'),
  contentType: lessonContentTypeEnum('content_type').notNull().default('text'),
  body: text('body'),
  contentUrl: text('content_url'),
  estimatedMinutes: integer('estimated_minutes'),
  position: integer('position').notNull(),
  isPreview: boolean('is_preview').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  foreignKey({ columns: [table.topicId, table.courseVersionId], foreignColumns: [topics.id, topics.courseVersionId], name: 'lessons_topic_version_fk' }).onDelete('cascade'),
  uniqueIndex('lessons_id_version_uq').on(table.id, table.courseVersionId),
  uniqueIndex('lessons_topic_position_uq').on(table.topicId, table.position),
  index('lessons_version_idx').on(table.courseVersionId),
  check('lessons_position_positive_ck', sql`${table.position} > 0`),
  check('lessons_estimated_minutes_ck', sql`${table.estimatedMinutes} IS NULL OR ${table.estimatedMinutes} > 0`),
]);

export const lessonPrerequisites = pgTable('lesson_prerequisites', {
  courseVersionId: uuid('course_version_id').notNull(),
  lessonId: uuid('lesson_id').notNull(),
  prerequisiteLessonId: uuid('prerequisite_lesson_id').notNull(),
  createdAt: createdAt(),
}, (table) => [
  primaryKey({ columns: [table.lessonId, table.prerequisiteLessonId] }),
  foreignKey({ columns: [table.lessonId, table.courseVersionId], foreignColumns: [lessons.id, lessons.courseVersionId], name: 'lesson_prerequisites_lesson_version_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.prerequisiteLessonId, table.courseVersionId], foreignColumns: [lessons.id, lessons.courseVersionId], name: 'lesson_prerequisites_prerequisite_version_fk' }).onDelete('cascade'),
  check('lesson_prerequisites_not_self_ck', sql`${table.lessonId} <> ${table.prerequisiteLessonId}`),
]);

export const enrollments = pgTable('enrollments', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  courseId: uuid('course_id').notNull(),
  courseVersionId: uuid('course_version_id').notNull(),
  status: enrollmentStatusEnum('status').notNull().default('active'),
  enrolledAt: timestamp('enrolled_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  updatedAt: updatedAt(),
}, (table) => [
  foreignKey({ columns: [table.courseVersionId, table.courseId], foreignColumns: [courseVersions.id, courseVersions.courseId], name: 'enrollments_course_version_course_fk' }).onDelete('restrict'),
  uniqueIndex('enrollments_user_version_uq').on(table.userId, table.courseVersionId),
  uniqueIndex('enrollments_id_user_version_uq').on(table.id, table.userId, table.courseVersionId),
  uniqueIndex('enrollments_id_version_uq').on(table.id, table.courseVersionId),
  uniqueIndex('enrollments_id_course_version_uq').on(table.id, table.courseId, table.courseVersionId),
  index('enrollments_user_status_idx').on(table.userId, table.status),
  index('enrollments_course_status_idx').on(table.courseId, table.status),
]);

export const lessonProgress = pgTable('lesson_progress', {
  enrollmentId: uuid('enrollment_id').notNull(),
  lessonId: uuid('lesson_id').notNull(),
  courseVersionId: uuid('course_version_id').notNull(),
  status: progressStatusEnum('status').notNull().default('not_started'),
  lastPositionSeconds: integer('last_position_seconds').notNull().default(0),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  updatedAt: updatedAt(),
}, (table) => [
  primaryKey({ columns: [table.enrollmentId, table.lessonId] }),
  foreignKey({ columns: [table.enrollmentId, table.courseVersionId], foreignColumns: [enrollments.id, enrollments.courseVersionId], name: 'lesson_progress_enrollment_version_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.lessonId, table.courseVersionId], foreignColumns: [lessons.id, lessons.courseVersionId], name: 'lesson_progress_lesson_version_fk' }).onDelete('restrict'),
  index('lesson_progress_status_idx').on(table.enrollmentId, table.status),
  check('lesson_progress_position_ck', sql`${table.lastPositionSeconds} >= 0`),
]);

export const assessments = pgTable('assessments', {
  id: uuid('id').defaultRandom().primaryKey(),
  courseVersionId: uuid('course_version_id').notNull(),
  lessonId: uuid('lesson_id'),
  kind: assessmentKindEnum('kind').notNull(),
  title: varchar('title', { length: 220 }).notNull(),
  instructions: text('instructions'),
  position: integer('position').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  foreignKey({ columns: [table.lessonId, table.courseVersionId], foreignColumns: [lessons.id, lessons.courseVersionId], name: 'assessments_lesson_version_fk' }).onDelete('restrict'),
  uniqueIndex('assessments_id_version_uq').on(table.id, table.courseVersionId),
  index('assessments_version_position_idx').on(table.courseVersionId, table.position),
  check('assessments_position_positive_ck', sql`${table.position} > 0`),
]);

export const assessmentVersions = pgTable('assessment_versions', {
  id: uuid('id').defaultRandom().primaryKey(),
  assessmentId: uuid('assessment_id').notNull(),
  courseVersionId: uuid('course_version_id').notNull(),
  versionNumber: integer('version_number').notNull(),
  attemptLimit: integer('attempt_limit').notNull().default(1),
  passMark: numeric('pass_mark', { precision: 5, scale: 2 }).notNull().default('60'),
  timeLimitMinutes: integer('time_limit_minutes'),
  requiredForCompletion: boolean('required_for_completion').notNull().default(false),
  isPublished: boolean('is_published').notNull().default(false),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  foreignKey({ columns: [table.assessmentId, table.courseVersionId], foreignColumns: [assessments.id, assessments.courseVersionId], name: 'assessment_versions_assessment_version_fk' }).onDelete('cascade'),
  uniqueIndex('assessment_versions_number_uq').on(table.assessmentId, table.versionNumber),
  uniqueIndex('assessment_versions_id_course_version_uq').on(table.id, table.courseVersionId),
  check('assessment_versions_number_ck', sql`${table.versionNumber} > 0`),
  check('assessment_versions_attempt_limit_ck', sql`${table.attemptLimit} > 0`),
  check('assessment_versions_pass_mark_ck', sql`${table.passMark} >= 0 AND ${table.passMark} <= 100`),
  check('assessment_versions_time_limit_ck', sql`${table.timeLimitMinutes} IS NULL OR ${table.timeLimitMinutes} > 0`),
]);

export const assessmentQuestions = pgTable('assessment_questions', {
  id: uuid('id').defaultRandom().primaryKey(),
  assessmentVersionId: uuid('assessment_version_id').notNull().references(() => assessmentVersions.id, { onDelete: 'cascade' }),
  questionType: questionTypeEnum('question_type').notNull(),
  prompt: text('prompt').notNull(),
  points: numeric('points', { precision: 8, scale: 2 }).notNull(),
  position: integer('position').notNull(),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex('assessment_questions_id_version_uq').on(table.id, table.assessmentVersionId),
  uniqueIndex('assessment_questions_version_position_uq').on(table.assessmentVersionId, table.position),
  check('assessment_questions_points_ck', sql`${table.points} > 0`),
  check('assessment_questions_position_ck', sql`${table.position} > 0`),
]);

export const assessmentOptions = pgTable('assessment_options', {
  id: uuid('id').defaultRandom().primaryKey(),
  questionId: uuid('question_id').notNull().references(() => assessmentQuestions.id, { onDelete: 'cascade' }),
  label: varchar('label', { length: 16 }).notNull(),
  optionText: text('option_text').notNull(),
  isCorrect: boolean('is_correct').notNull().default(false),
  position: integer('position').notNull(),
}, (table) => [
  uniqueIndex('assessment_options_question_label_uq').on(table.questionId, table.label),
  uniqueIndex('assessment_options_question_position_uq').on(table.questionId, table.position),
]);

export const assessmentAttempts = pgTable('assessment_attempts', {
  id: uuid('id').defaultRandom().primaryKey(),
  enrollmentId: uuid('enrollment_id').notNull(),
  courseVersionId: uuid('course_version_id').notNull(),
  assessmentVersionId: uuid('assessment_version_id').notNull(),
  attemptNumber: integer('attempt_number').notNull(),
  status: attemptStatusEnum('status').notNull().default('in_progress'),
  idempotencyKey: varchar('idempotency_key', { length: 128 }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  gradedAt: timestamp('graded_at', { withTimezone: true }),
  score: numeric('score', { precision: 8, scale: 2 }),
  maxScore: numeric('max_score', { precision: 8, scale: 2 }),
  passed: boolean('passed'),
}, (table) => [
  foreignKey({ columns: [table.enrollmentId, table.courseVersionId], foreignColumns: [enrollments.id, enrollments.courseVersionId], name: 'attempts_enrollment_version_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.assessmentVersionId, table.courseVersionId], foreignColumns: [assessmentVersions.id, assessmentVersions.courseVersionId], name: 'attempts_assessment_course_version_fk' }).onDelete('restrict'),
  uniqueIndex('attempts_id_assessment_version_uq').on(table.id, table.assessmentVersionId),
  uniqueIndex('attempts_enrollment_version_number_uq').on(table.enrollmentId, table.assessmentVersionId, table.attemptNumber),
  uniqueIndex('attempts_idempotency_key_uq').on(table.idempotencyKey).where(sql`${table.idempotencyKey} IS NOT NULL`),
  index('attempts_enrollment_status_idx').on(table.enrollmentId, table.status),
  check('attempts_number_positive_ck', sql`${table.attemptNumber} > 0`),
  check('attempts_score_nonnegative_ck', sql`${table.score} IS NULL OR ${table.score} >= 0`),
  check('attempts_max_score_positive_ck', sql`${table.maxScore} IS NULL OR ${table.maxScore} > 0`),
]);

export const attemptAnswers = pgTable('attempt_answers', {
  id: uuid('id').defaultRandom().primaryKey(),
  attemptId: uuid('attempt_id').notNull(),
  assessmentVersionId: uuid('assessment_version_id').notNull(),
  questionId: uuid('question_id').notNull(),
  answer: jsonb('answer').$type<unknown>().notNull().default({}),
  awardedPoints: numeric('awarded_points', { precision: 8, scale: 2 }).notNull().default('0'),
  feedback: text('feedback'),
  answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  foreignKey({ columns: [table.attemptId, table.assessmentVersionId], foreignColumns: [assessmentAttempts.id, assessmentAttempts.assessmentVersionId], name: 'attempt_answers_attempt_version_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.questionId, table.assessmentVersionId], foreignColumns: [assessmentQuestions.id, assessmentQuestions.assessmentVersionId], name: 'attempt_answers_question_version_fk' }).onDelete('restrict'),
  uniqueIndex('attempt_answers_attempt_question_uq').on(table.attemptId, table.questionId),
  check('attempt_answers_points_nonnegative_ck', sql`${table.awardedPoints} >= 0`),
]);

export const assignmentSubmissions = pgTable('assignment_submissions', {
  id: uuid('id').defaultRandom().primaryKey(),
  attemptId: uuid('attempt_id').notNull().references(() => assessmentAttempts.id, { onDelete: 'cascade' }),
  bodyText: text('body_text'),
  attachmentKey: text('attachment_key'),
  status: submissionStatusEnum('status').notNull().default('submitted'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex('assignment_submissions_attempt_uq').on(table.attemptId),
  check('assignment_submissions_content_ck', sql`nullif(btrim(coalesce(${table.bodyText}, '')), '') IS NOT NULL OR ${table.attachmentKey} IS NOT NULL`),
]);

export const rubricCriteria = pgTable('rubric_criteria', {
  id: uuid('id').defaultRandom().primaryKey(),
  assessmentVersionId: uuid('assessment_version_id').notNull().references(() => assessmentVersions.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 180 }).notNull(),
  description: text('description'),
  maxPoints: numeric('max_points', { precision: 8, scale: 2 }).notNull(),
  position: integer('position').notNull(),
}, (table) => [
  uniqueIndex('rubric_criteria_id_version_uq').on(table.id, table.assessmentVersionId),
  uniqueIndex('rubric_criteria_version_position_uq').on(table.assessmentVersionId, table.position),
  check('rubric_criteria_points_ck', sql`${table.maxPoints} > 0`),
]);

export const gradeRecords = pgTable('grade_records', {
  id: uuid('id').defaultRandom().primaryKey(),
  attemptId: uuid('attempt_id').notNull(),
  assessmentVersionId: uuid('assessment_version_id').notNull(),
  graderId: uuid('grader_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  revisionNumber: integer('revision_number').notNull(),
  totalScore: numeric('total_score', { precision: 8, scale: 2 }).notNull(),
  maximumScore: numeric('maximum_score', { precision: 8, scale: 2 }).notNull(),
  feedback: text('feedback'),
  isFinal: boolean('is_final').notNull().default(true),
  gradedAt: timestamp('graded_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  foreignKey({ columns: [table.attemptId, table.assessmentVersionId], foreignColumns: [assessmentAttempts.id, assessmentAttempts.assessmentVersionId], name: 'grade_records_attempt_version_fk' }).onDelete('cascade'),
  uniqueIndex('grade_records_id_version_uq').on(table.id, table.assessmentVersionId),
  uniqueIndex('grade_records_attempt_revision_uq').on(table.attemptId, table.revisionNumber),
  check('grade_records_revision_ck', sql`${table.revisionNumber} > 0`),
  check('grade_records_score_range_ck', sql`${table.totalScore} >= 0 AND ${table.maximumScore} > 0 AND ${table.totalScore} <= ${table.maximumScore}`),
]);

export const gradeRubricScores = pgTable('grade_rubric_scores', {
  gradeRecordId: uuid('grade_record_id').notNull(),
  assessmentVersionId: uuid('assessment_version_id').notNull(),
  criterionId: uuid('criterion_id').notNull(),
  awardedPoints: numeric('awarded_points', { precision: 8, scale: 2 }).notNull(),
  assessorComment: text('assessor_comment'),
}, (table) => [
  primaryKey({ columns: [table.gradeRecordId, table.criterionId] }),
  foreignKey({ columns: [table.gradeRecordId, table.assessmentVersionId], foreignColumns: [gradeRecords.id, gradeRecords.assessmentVersionId], name: 'grade_rubric_scores_grade_version_fk' }).onDelete('cascade'),
  foreignKey({ columns: [table.criterionId, table.assessmentVersionId], foreignColumns: [rubricCriteria.id, rubricCriteria.assessmentVersionId], name: 'grade_rubric_scores_criterion_version_fk' }).onDelete('restrict'),
  check('grade_rubric_scores_nonnegative_ck', sql`${table.awardedPoints} >= 0`),
]);

export const certificates = pgTable('certificates', {
  id: uuid('id').defaultRandom().primaryKey(),
  enrollmentId: uuid('enrollment_id').notNull(),
  courseId: uuid('course_id').notNull(),
  courseVersionId: uuid('course_version_id').notNull(),
  certificateNumber: varchar('certificate_number', { length: 80 }).notNull(),
  issuedBy: uuid('issued_by').references(() => users.id, { onDelete: 'set null' }),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  foreignKey({ columns: [table.enrollmentId, table.courseId, table.courseVersionId], foreignColumns: [enrollments.id, enrollments.courseId, enrollments.courseVersionId], name: 'certificates_enrollment_course_version_fk' }).onDelete('restrict'),
  uniqueIndex('certificates_enrollment_uq').on(table.enrollmentId),
  uniqueIndex('certificates_number_uq').on(table.certificateNumber),
  index('certificates_course_version_idx').on(table.courseVersionId),
]);

export const notifications = pgTable('notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channel: notificationChannelEnum('channel').notNull(),
  status: notificationStatusEnum('status').notNull().default('pending'),
  title: varchar('title', { length: 220 }).notNull(),
  body: text('body').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  dedupeKey: varchar('dedupe_key', { length: 180 }),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  uniqueIndex('notifications_user_dedupe_uq').on(table.userId, table.dedupeKey),
  index('notifications_user_status_created_idx').on(table.userId, table.status, table.createdAt),
]);

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  action: varchar('action', { length: 120 }).notNull(),
  entityType: varchar('entity_type', { length: 120 }).notNull(),
  entityId: uuid('entity_id'),
  context: jsonb('context').$type<Record<string, unknown>>().notNull().default({}),
  requestId: varchar('request_id', { length: 128 }),
  createdAt: createdAt(),
}, (table) => [
  index('audit_logs_entity_idx').on(table.entityType, table.entityId, table.createdAt),
  index('audit_logs_actor_created_idx').on(table.actorId, table.createdAt),
]);

export const outboxEvents = pgTable('outbox_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  eventType: varchar('event_type', { length: 160 }).notNull(),
  aggregateType: varchar('aggregate_type', { length: 120 }).notNull(),
  aggregateId: uuid('aggregate_id').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  dedupeKey: varchar('dedupe_key', { length: 180 }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  createdAt: createdAt(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  deadLetteredAt: timestamp('dead_lettered_at', { withTimezone: true }),
}, (table) => [
  uniqueIndex('outbox_events_dedupe_uq').on(table.dedupeKey),
  index('outbox_events_pending_idx').on(table.createdAt),
  check('outbox_events_attempts_ck', sql`${table.attempts} >= 0`),
]);
