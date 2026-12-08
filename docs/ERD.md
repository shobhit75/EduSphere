# EduSphere entity relationship diagram

The diagram shows the primary relationships in the initial PostgreSQL schema. It is a logical overview; the SQL migration defines exact columns, keys, checks, and indexes.

```mermaid
erDiagram
  USERS ||--o{ USER_ROLES : has
  USERS ||--o{ AUTH_SESSIONS : opens
  USERS ||--o{ COURSES : owns
  USERS ||--o{ COURSE_MEMBERS : assigned
  COURSES ||--o{ COURSE_VERSIONS : versions
  COURSE_VERSIONS ||--o{ TOPICS : contains
  TOPICS ||--o{ LESSONS : contains
  LESSONS ||--o{ LESSON_PREREQUISITES : has_prerequisite
  COURSES ||--o{ ENROLLMENTS : receives
  COURSE_VERSIONS ||--o{ ENROLLMENTS : pins
  ENROLLMENTS ||--o{ LESSON_PROGRESS : records
  LESSONS ||--o{ LESSON_PROGRESS : tracked
  COURSE_VERSIONS ||--o{ ASSESSMENTS : includes
  ASSESSMENTS ||--o{ ASSESSMENT_VERSIONS : versions
  ASSESSMENT_VERSIONS ||--o{ ASSESSMENT_QUESTIONS : asks
  ASSESSMENT_QUESTIONS ||--o{ ASSESSMENT_OPTIONS : offers
  ENROLLMENTS ||--o{ ASSESSMENT_ATTEMPTS : makes
  ASSESSMENT_VERSIONS ||--o{ ASSESSMENT_ATTEMPTS : governs
  ASSESSMENT_ATTEMPTS ||--o{ ATTEMPT_ANSWERS : captures
  ASSESSMENT_QUESTIONS ||--o{ ATTEMPT_ANSWERS : answered
  ASSESSMENT_ATTEMPTS ||--o| ASSIGNMENT_SUBMISSIONS : may_have
  ASSESSMENT_VERSIONS ||--o{ RUBRIC_CRITERIA : defines
  ASSESSMENT_ATTEMPTS ||--o{ GRADE_RECORDS : receives
  GRADE_RECORDS ||--o{ GRADE_RUBRIC_SCORES : details
  RUBRIC_CRITERIA ||--o{ GRADE_RUBRIC_SCORES : scored
  ENROLLMENTS ||--o| CERTIFICATES : may_earn
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ AUDIT_LOGS : performs

  USERS {
    uuid id PK
    varchar email UK
    varchar display_name
    text password_hash
    user_status status
  }
  COURSES {
    uuid id PK
    varchar slug UK
    uuid owner_id FK
    course_visibility visibility
  }
  COURSE_VERSIONS {
    uuid id PK
    uuid course_id FK
    int version_number
    course_version_status status
  }
  TOPICS {
    uuid id PK
    uuid course_version_id FK
    int position
  }
  LESSONS {
    uuid id PK
    uuid topic_id FK
    uuid course_version_id FK
    lesson_content_type content_type
    int position
  }
  ENROLLMENTS {
    uuid id PK
    uuid user_id FK
    uuid course_id FK
    uuid course_version_id FK
    enrollment_status status
  }
  LESSON_PROGRESS {
    uuid enrollment_id PK,FK
    uuid lesson_id PK,FK
    progress_status status
  }
  ASSESSMENTS {
    uuid id PK
    uuid course_version_id FK
    assessment_kind kind
  }
  ASSESSMENT_VERSIONS {
    uuid id PK
    uuid assessment_id FK
    int version_number
    int attempt_limit
    numeric pass_mark
  }
  ASSESSMENT_ATTEMPTS {
    uuid id PK
    uuid enrollment_id FK
    uuid assessment_version_id FK
    int attempt_number
    attempt_status status
  }
  GRADE_RECORDS {
    uuid id PK
    uuid attempt_id FK
    int revision_number
    numeric total_score
    boolean is_final
  }
  CERTIFICATES {
    uuid id PK
    uuid enrollment_id FK
    varchar certificate_number UK
    timestamptz issued_at
    timestamptz revoked_at
  }
```
