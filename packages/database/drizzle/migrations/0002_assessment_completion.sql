ALTER TABLE assessment_versions
  ADD COLUMN required_for_completion boolean NOT NULL DEFAULT false;

CREATE INDEX assessment_versions_required_idx
  ON assessment_versions (course_version_id, is_published)
  WHERE required_for_completion = true;
