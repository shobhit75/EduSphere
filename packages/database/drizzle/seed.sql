-- Synthetic local fixtures only. The demo accounts intentionally have no password hash.
-- They cannot sign in until credentials are provisioned through the authentication workflow.
INSERT INTO users (id, email, display_name, status)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'instructor@edusphere.local', 'Demo Instructor', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'learner@edusphere.local', 'Demo Learner', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO user_roles (user_id, role)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'instructor'),
  ('22222222-2222-4222-8222-222222222222', 'learner')
ON CONFLICT DO NOTHING;

INSERT INTO courses (id, slug, owner_id, visibility)
VALUES (
  '33333333-3333-4333-8333-333333333333',
  'sample-data-literacy',
  '11111111-1111-4111-8111-111111111111',
  'public'
)
ON CONFLICT DO NOTHING;

INSERT INTO course_versions (
  id, course_id, version_number, title, description, status, created_by, published_at
)
VALUES (
  '44444444-4444-4444-8444-444444444444',
  '33333333-3333-4333-8333-333333333333',
  1,
  'Data Literacy Basics',
  'A synthetic starter course used to verify the EduSphere learning data model.',
  'published',
  '11111111-1111-4111-8111-111111111111',
  now()
)
ON CONFLICT DO NOTHING;

INSERT INTO topics (id, course_version_id, title, description, position)
VALUES (
  '55555555-5555-4555-8555-555555555555',
  '44444444-4444-4444-8444-444444444444',
  'Getting started',
  'Understand the basic learning workflow.',
  1
)
ON CONFLICT DO NOTHING;

INSERT INTO lessons (
  id, course_version_id, topic_id, title, summary, content_type, body, position, is_preview
)
VALUES (
  '66666666-6666-4666-8666-666666666666',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  'What is data literacy?',
  'A short introduction to working with information.',
  'text',
  'Data literacy is the ability to read, understand, question, and communicate with data. This is synthetic sample lesson content.',
  1,
  true
)
ON CONFLICT DO NOTHING;

INSERT INTO assessments (id, course_version_id, lesson_id, kind, title, instructions, position)
VALUES (
  '77777777-7777-4777-8777-777777777777',
  '44444444-4444-4444-8444-444444444444',
  '66666666-6666-4666-8666-666666666666',
  'quiz',
  'Data literacy check',
  'Choose the best answer.',
  1
)
ON CONFLICT DO NOTHING;

INSERT INTO assessment_versions (
  id, assessment_id, course_version_id, version_number, attempt_limit, pass_mark, is_published, published_at
)
VALUES (
  '88888888-8888-4888-8888-888888888888',
  '77777777-7777-4777-8777-777777777777',
  '44444444-4444-4444-8444-444444444444',
  1,
  2,
  60,
  true,
  now()
)
ON CONFLICT DO NOTHING;

INSERT INTO assessment_questions (id, assessment_version_id, question_type, prompt, points, position)
VALUES (
  '99999999-9999-4999-8999-999999999999',
  '88888888-8888-4888-8888-888888888888',
  'single_choice',
  'Which action best describes data literacy?',
  1,
  1
)
ON CONFLICT DO NOTHING;

INSERT INTO assessment_options (id, question_id, label, option_text, is_correct, position)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '99999999-9999-4999-8999-999999999999', 'A', 'Only memorizing spreadsheet shortcuts', false, 1),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '99999999-9999-4999-8999-999999999999', 'B', 'Reading, questioning, and communicating with data', true, 2),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '99999999-9999-4999-8999-999999999999', 'C', 'Avoiding evidence when making decisions', false, 3)
ON CONFLICT DO NOTHING;

INSERT INTO enrollments (id, user_id, course_id, course_version_id, status)
VALUES (
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  'active'
)
ON CONFLICT DO NOTHING;

INSERT INTO lesson_progress (enrollment_id, lesson_id, course_version_id, status)
VALUES (
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  '66666666-6666-4666-8666-666666666666',
  '44444444-4444-4444-8444-444444444444',
  'not_started'
)
ON CONFLICT DO NOTHING;
