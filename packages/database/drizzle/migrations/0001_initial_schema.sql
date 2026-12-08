-- EduSphere initial learning-domain schema.
-- PostgreSQL is the system of record. Apply through npm run db:migrate.

CREATE TYPE app_role AS ENUM ('learner', 'instructor', 'course_author', 'assessor', 'administrator');
CREATE TYPE user_status AS ENUM ('active', 'suspended', 'invited');
CREATE TYPE course_visibility AS ENUM ('private', 'public', 'unlisted');
CREATE TYPE course_version_status AS ENUM ('draft', 'published', 'archived');
CREATE TYPE course_member_role AS ENUM ('instructor', 'course_author', 'assessor');
CREATE TYPE lesson_content_type AS ENUM ('text', 'video', 'file', 'external');
CREATE TYPE enrollment_status AS ENUM ('active', 'completed', 'cancelled', 'expired');
CREATE TYPE progress_status AS ENUM ('not_started', 'in_progress', 'completed');
CREATE TYPE assessment_kind AS ENUM ('quiz', 'assignment');
CREATE TYPE question_type AS ENUM ('single_choice', 'multiple_choice', 'short_text', 'long_text');
CREATE TYPE attempt_status AS ENUM ('in_progress', 'submitted', 'graded', 'voided');
CREATE TYPE submission_status AS ENUM ('submitted', 'under_review', 'graded', 'returned');
CREATE TYPE notification_channel AS ENUM ('in_app', 'email');
CREATE TYPE notification_status AS ENUM ('pending', 'sent', 'failed', 'read');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(320) NOT NULL,
  display_name varchar(120) NOT NULL,
  password_hash text,
  status user_status NOT NULL DEFAULT 'active',
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));
CREATE INDEX users_status_idx ON users (status);

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role app_role NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assigned_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, role)
);
CREATE INDEX user_roles_role_idx ON user_roles (role);

CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash varchar(128) NOT NULL,
  user_agent text,
  ip_address varchar(64),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX auth_sessions_token_hash_uq ON auth_sessions (token_hash);
CREATE INDEX auth_sessions_user_expiry_idx ON auth_sessions (user_id, expires_at);

CREATE TABLE courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug varchar(180) NOT NULL,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  visibility course_visibility NOT NULL DEFAULT 'private',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX courses_slug_lower_uq ON courses (lower(slug));
CREATE UNIQUE INDEX courses_id_owner_uq ON courses (id, owner_id);
CREATE INDEX courses_owner_updated_idx ON courses (owner_id, updated_at);
CREATE INDEX courses_visibility_idx ON courses (visibility);

CREATE TABLE course_members (
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role course_member_role NOT NULL,
  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, user_id, role)
);
CREATE INDEX course_members_user_role_idx ON course_members (user_id, role);

CREATE TABLE course_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  title varchar(220) NOT NULL,
  description text,
  status course_version_status NOT NULL DEFAULT 'draft',
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_versions_number_positive_ck CHECK (version_number > 0),
  CONSTRAINT course_versions_course_number_uq UNIQUE (course_id, version_number),
  CONSTRAINT course_versions_id_course_uq UNIQUE (id, course_id)
);
CREATE INDEX course_versions_status_idx ON course_versions (status);

CREATE TABLE topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_version_id uuid NOT NULL REFERENCES course_versions(id) ON DELETE CASCADE,
  title varchar(220) NOT NULL,
  description text,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT topics_position_positive_ck CHECK (position > 0),
  CONSTRAINT topics_version_position_uq UNIQUE (course_version_id, position),
  CONSTRAINT topics_id_version_uq UNIQUE (id, course_version_id)
);

CREATE TABLE lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_version_id uuid NOT NULL,
  topic_id uuid NOT NULL,
  title varchar(220) NOT NULL,
  summary text,
  content_type lesson_content_type NOT NULL DEFAULT 'text',
  body text,
  content_url text,
  estimated_minutes integer,
  position integer NOT NULL,
  is_preview boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lessons_topic_version_fk FOREIGN KEY (topic_id, course_version_id)
    REFERENCES topics(id, course_version_id) ON DELETE CASCADE,
  CONSTRAINT lessons_position_positive_ck CHECK (position > 0),
  CONSTRAINT lessons_estimated_minutes_ck CHECK (estimated_minutes IS NULL OR estimated_minutes > 0),
  CONSTRAINT lessons_id_version_uq UNIQUE (id, course_version_id),
  CONSTRAINT lessons_topic_position_uq UNIQUE (topic_id, position)
);
CREATE INDEX lessons_version_idx ON lessons (course_version_id);

CREATE TABLE lesson_prerequisites (
  course_version_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  prerequisite_lesson_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lesson_id, prerequisite_lesson_id),
  CONSTRAINT lesson_prerequisites_lesson_version_fk FOREIGN KEY (lesson_id, course_version_id)
    REFERENCES lessons(id, course_version_id) ON DELETE CASCADE,
  CONSTRAINT lesson_prerequisites_prerequisite_version_fk FOREIGN KEY (prerequisite_lesson_id, course_version_id)
    REFERENCES lessons(id, course_version_id) ON DELETE CASCADE,
  CONSTRAINT lesson_prerequisites_not_self_ck CHECK (lesson_id <> prerequisite_lesson_id)
);

CREATE TABLE enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  course_id uuid NOT NULL,
  course_version_id uuid NOT NULL,
  status enrollment_status NOT NULL DEFAULT 'active',
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT enrollments_course_version_course_fk FOREIGN KEY (course_version_id, course_id)
    REFERENCES course_versions(id, course_id) ON DELETE RESTRICT,
  CONSTRAINT enrollments_user_version_uq UNIQUE (user_id, course_version_id),
  CONSTRAINT enrollments_id_user_version_uq UNIQUE (id, user_id, course_version_id),
  CONSTRAINT enrollments_id_version_uq UNIQUE (id, course_version_id),
  CONSTRAINT enrollments_id_course_version_uq UNIQUE (id, course_id, course_version_id)
);
CREATE INDEX enrollments_user_status_idx ON enrollments (user_id, status);
CREATE INDEX enrollments_course_status_idx ON enrollments (course_id, status);

CREATE TABLE lesson_progress (
  enrollment_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  course_version_id uuid NOT NULL,
  status progress_status NOT NULL DEFAULT 'not_started',
  last_position_seconds integer NOT NULL DEFAULT 0,
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (enrollment_id, lesson_id),
  CONSTRAINT lesson_progress_enrollment_version_fk FOREIGN KEY (enrollment_id, course_version_id)
    REFERENCES enrollments(id, course_version_id) ON DELETE CASCADE,
  CONSTRAINT lesson_progress_lesson_version_fk FOREIGN KEY (lesson_id, course_version_id)
    REFERENCES lessons(id, course_version_id) ON DELETE RESTRICT,
  CONSTRAINT lesson_progress_position_ck CHECK (last_position_seconds >= 0)
);
CREATE INDEX lesson_progress_status_idx ON lesson_progress (enrollment_id, status);

CREATE TABLE assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_version_id uuid NOT NULL,
  lesson_id uuid,
  kind assessment_kind NOT NULL,
  title varchar(220) NOT NULL,
  instructions text,
  position integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessments_lesson_version_fk FOREIGN KEY (lesson_id, course_version_id)
    REFERENCES lessons(id, course_version_id) ON DELETE RESTRICT,
  CONSTRAINT assessments_id_version_uq UNIQUE (id, course_version_id),
  CONSTRAINT assessments_position_positive_ck CHECK (position > 0)
);
CREATE INDEX assessments_version_position_idx ON assessments (course_version_id, position);

CREATE TABLE assessment_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL,
  course_version_id uuid NOT NULL,
  version_number integer NOT NULL,
  attempt_limit integer NOT NULL DEFAULT 1,
  pass_mark numeric(5,2) NOT NULL DEFAULT 60,
  time_limit_minutes integer,
  is_published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_versions_assessment_version_fk FOREIGN KEY (assessment_id, course_version_id)
    REFERENCES assessments(id, course_version_id) ON DELETE CASCADE,
  CONSTRAINT assessment_versions_number_uq UNIQUE (assessment_id, version_number),
  CONSTRAINT assessment_versions_id_course_version_uq UNIQUE (id, course_version_id),
  CONSTRAINT assessment_versions_number_ck CHECK (version_number > 0),
  CONSTRAINT assessment_versions_attempt_limit_ck CHECK (attempt_limit > 0),
  CONSTRAINT assessment_versions_pass_mark_ck CHECK (pass_mark >= 0 AND pass_mark <= 100),
  CONSTRAINT assessment_versions_time_limit_ck CHECK (time_limit_minutes IS NULL OR time_limit_minutes > 0)
);

CREATE TABLE assessment_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_version_id uuid NOT NULL REFERENCES assessment_versions(id) ON DELETE CASCADE,
  question_type question_type NOT NULL,
  prompt text NOT NULL,
  points numeric(8,2) NOT NULL,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_questions_id_version_uq UNIQUE (id, assessment_version_id),
  CONSTRAINT assessment_questions_version_position_uq UNIQUE (assessment_version_id, position),
  CONSTRAINT assessment_questions_points_ck CHECK (points > 0),
  CONSTRAINT assessment_questions_position_ck CHECK (position > 0)
);

CREATE TABLE assessment_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES assessment_questions(id) ON DELETE CASCADE,
  label varchar(16) NOT NULL,
  option_text text NOT NULL,
  is_correct boolean NOT NULL DEFAULT false,
  position integer NOT NULL,
  CONSTRAINT assessment_options_question_label_uq UNIQUE (question_id, label),
  CONSTRAINT assessment_options_question_position_uq UNIQUE (question_id, position)
);

CREATE TABLE assessment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL,
  course_version_id uuid NOT NULL,
  assessment_version_id uuid NOT NULL,
  attempt_number integer NOT NULL,
  status attempt_status NOT NULL DEFAULT 'in_progress',
  idempotency_key varchar(128),
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  graded_at timestamptz,
  score numeric(8,2),
  max_score numeric(8,2),
  passed boolean,
  CONSTRAINT attempts_enrollment_version_fk FOREIGN KEY (enrollment_id, course_version_id)
    REFERENCES enrollments(id, course_version_id) ON DELETE CASCADE,
  CONSTRAINT attempts_assessment_course_version_fk FOREIGN KEY (assessment_version_id, course_version_id)
    REFERENCES assessment_versions(id, course_version_id) ON DELETE RESTRICT,
  CONSTRAINT attempts_id_assessment_version_uq UNIQUE (id, assessment_version_id),
  CONSTRAINT attempts_enrollment_version_number_uq UNIQUE (enrollment_id, assessment_version_id, attempt_number),
  CONSTRAINT attempts_number_positive_ck CHECK (attempt_number > 0),
  CONSTRAINT attempts_score_nonnegative_ck CHECK (score IS NULL OR score >= 0),
  CONSTRAINT attempts_max_score_positive_ck CHECK (max_score IS NULL OR max_score > 0)
);
CREATE UNIQUE INDEX attempts_idempotency_key_uq ON assessment_attempts (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX attempts_enrollment_status_idx ON assessment_attempts (enrollment_id, status);

CREATE TABLE attempt_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL,
  assessment_version_id uuid NOT NULL,
  question_id uuid NOT NULL,
  answer jsonb NOT NULL DEFAULT '{}'::jsonb,
  awarded_points numeric(8,2) NOT NULL DEFAULT 0,
  feedback text,
  answered_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attempt_answers_attempt_version_fk FOREIGN KEY (attempt_id, assessment_version_id)
    REFERENCES assessment_attempts(id, assessment_version_id) ON DELETE CASCADE,
  CONSTRAINT attempt_answers_question_version_fk FOREIGN KEY (question_id, assessment_version_id)
    REFERENCES assessment_questions(id, assessment_version_id) ON DELETE RESTRICT,
  CONSTRAINT attempt_answers_attempt_question_uq UNIQUE (attempt_id, question_id),
  CONSTRAINT attempt_answers_points_nonnegative_ck CHECK (awarded_points >= 0)
);

CREATE TABLE assignment_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES assessment_attempts(id) ON DELETE CASCADE,
  body_text text,
  attachment_key text,
  status submission_status NOT NULL DEFAULT 'submitted',
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignment_submissions_attempt_uq UNIQUE (attempt_id),
  CONSTRAINT assignment_submissions_content_ck CHECK (
    nullif(btrim(coalesce(body_text, '')), '') IS NOT NULL OR attachment_key IS NOT NULL
  )
);

CREATE TABLE rubric_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_version_id uuid NOT NULL REFERENCES assessment_versions(id) ON DELETE CASCADE,
  name varchar(180) NOT NULL,
  description text,
  max_points numeric(8,2) NOT NULL,
  position integer NOT NULL,
  CONSTRAINT rubric_criteria_id_version_uq UNIQUE (id, assessment_version_id),
  CONSTRAINT rubric_criteria_version_position_uq UNIQUE (assessment_version_id, position),
  CONSTRAINT rubric_criteria_points_ck CHECK (max_points > 0)
);

CREATE TABLE grade_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL,
  assessment_version_id uuid NOT NULL,
  grader_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  revision_number integer NOT NULL,
  total_score numeric(8,2) NOT NULL,
  maximum_score numeric(8,2) NOT NULL,
  feedback text,
  is_final boolean NOT NULL DEFAULT true,
  graded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT grade_records_attempt_version_fk FOREIGN KEY (attempt_id, assessment_version_id)
    REFERENCES assessment_attempts(id, assessment_version_id) ON DELETE CASCADE,
  CONSTRAINT grade_records_id_version_uq UNIQUE (id, assessment_version_id),
  CONSTRAINT grade_records_attempt_revision_uq UNIQUE (attempt_id, revision_number),
  CONSTRAINT grade_records_revision_ck CHECK (revision_number > 0),
  CONSTRAINT grade_records_score_range_ck CHECK (
    total_score >= 0 AND maximum_score > 0 AND total_score <= maximum_score
  )
);

CREATE TABLE grade_rubric_scores (
  grade_record_id uuid NOT NULL,
  assessment_version_id uuid NOT NULL,
  criterion_id uuid NOT NULL,
  awarded_points numeric(8,2) NOT NULL,
  assessor_comment text,
  PRIMARY KEY (grade_record_id, criterion_id),
  CONSTRAINT grade_rubric_scores_grade_version_fk FOREIGN KEY (grade_record_id, assessment_version_id)
    REFERENCES grade_records(id, assessment_version_id) ON DELETE CASCADE,
  CONSTRAINT grade_rubric_scores_criterion_version_fk FOREIGN KEY (criterion_id, assessment_version_id)
    REFERENCES rubric_criteria(id, assessment_version_id) ON DELETE RESTRICT,
  CONSTRAINT grade_rubric_scores_nonnegative_ck CHECK (awarded_points >= 0)
);

CREATE TABLE certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL,
  course_id uuid NOT NULL,
  course_version_id uuid NOT NULL,
  certificate_number varchar(80) NOT NULL,
  issued_by uuid REFERENCES users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT certificates_enrollment_course_version_fk FOREIGN KEY (enrollment_id, course_id, course_version_id)
    REFERENCES enrollments(id, course_id, course_version_id) ON DELETE RESTRICT,
  CONSTRAINT certificates_enrollment_uq UNIQUE (enrollment_id),
  CONSTRAINT certificates_number_uq UNIQUE (certificate_number)
);
CREATE INDEX certificates_course_version_idx ON certificates (course_version_id);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel notification_channel NOT NULL,
  status notification_status NOT NULL DEFAULT 'pending',
  title varchar(220) NOT NULL,
  body text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key varchar(180),
  scheduled_at timestamptz,
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX notifications_user_dedupe_uq ON notifications (user_id, dedupe_key);
CREATE INDEX notifications_user_status_created_idx ON notifications (user_id, status, created_at);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(120) NOT NULL,
  entity_type varchar(120) NOT NULL,
  entity_id uuid,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id varchar(128),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id, created_at);
CREATE INDEX audit_logs_actor_created_idx ON audit_logs (actor_id, created_at);

CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type varchar(160) NOT NULL,
  aggregate_type varchar(120) NOT NULL,
  aggregate_id uuid NOT NULL,
  payload jsonb NOT NULL,
  dedupe_key varchar(180) NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  dead_lettered_at timestamptz,
  CONSTRAINT outbox_events_dedupe_uq UNIQUE (dedupe_key),
  CONSTRAINT outbox_events_attempts_ck CHECK (attempts >= 0)
);
CREATE INDEX outbox_events_pending_idx ON outbox_events (created_at);
