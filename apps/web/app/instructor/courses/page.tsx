'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';
import { courseRequest, type CourseStudio, type CourseSummary } from '@/lib/course-api';

type EditableLessonType = 'text' | 'video' | 'file' | 'external';

export default function InstructorCoursesPage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [selected, setSelected] = useState<CourseStudio | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [courseTitle, setCourseTitle] = useState('');
  const [courseDescription, setCourseDescription] = useState('');
  const [editCourseTitle, setEditCourseTitle] = useState('');
  const [editCourseDescription, setEditCourseDescription] = useState('');
  const [topicTitle, setTopicTitle] = useState('');
  const [topicDescription, setTopicDescription] = useState('');

  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonSummary, setLessonSummary] = useState('');
  const [lessonBody, setLessonBody] = useState('');
  const [lessonMinutes, setLessonMinutes] = useState('8');
  const [lessonType, setLessonType] = useState<EditableLessonType>('text');
  const [lessonUrl, setLessonUrl] = useState('');
  const [lessonFile, setLessonFile] = useState<File | null>(null);

  const loadStudio = useCallback(async (id: string) => {
    const studio = await courseRequest<CourseStudio>(id + '/studio');
    setSelected(studio);
    setEditCourseTitle(studio.version.title);
    setEditCourseDescription(studio.version.description ?? '');
  }, []);

  const loadCourses = useCallback(async () => {
    setCourses((await courseRequest<{ courses: CourseSummary[] }>('mine')).courses);
  }, []);

  useEffect(() => {
    let active = true;
    authRequest<{ user: AuthUser }>('me')
      .then(async (session) => {
        if (!active) return;
        if (!session.user.roles.some((role) => ['instructor', 'course_author', 'administrator'].includes(role))) {
          router.replace('/workspace');
          return;
        }
        setUser(session.user);
        try {
          const result = await courseRequest<{ courses: CourseSummary[] }>('mine');
          if (active) setCourses(result.courses);
        } catch (reason) {
          if (active) setError(reason instanceof Error ? reason.message : 'Could not load your courses.');
        }
      })
      .catch(() => {
        if (active) router.replace('/login?next=' + encodeURIComponent('/instructor/courses'));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [router]);

  async function uploadMedia(courseId: string, file: File, lessonContentType: 'video' | 'file'): Promise<string> {
    const allowed = lessonContentType === 'file'
      ? file.type === 'application/pdf'
      : ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type);
    if (!allowed) throw new Error(lessonContentType === 'file'
      ? 'Choose a PDF file.'
      : 'Choose an MP4, WebM, or QuickTime video.');
    const maxBytes = lessonContentType === 'file' ? 50 * 1024 * 1024 : 500 * 1024 * 1024;
    if (file.size > maxBytes) throw new Error(lessonContentType === 'file'
      ? 'PDF files must be 50 MB or smaller.'
      : 'Videos must be 500 MB or smaller.');

    const signed = await courseRequest<{
      uploadUrl: string;
      publicUrl: string;
      objectKey: string;
      expiresInSeconds: number;
    }>(courseId + '/media/upload-url', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, contentType: file.type, sizeBytes: file.size }),
    });
    const upload = await fetch(signed.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!upload.ok) throw new Error('The storage service rejected the file upload. Check the storage bucket CORS settings and try again.');
    return signed.publicUrl;
  }

  async function createCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await courseRequest<{ course: { id: string } }>('', {
        method: 'POST', body: JSON.stringify({ title: courseTitle, description: courseDescription }),
      });
      setCourseTitle(''); setCourseDescription('');
      await loadCourses(); await loadStudio(result.course.id);
      setNotice('Draft created. Add topics and lessons, then publish.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create course.'); }
    finally { setBusy(false); }
  }

  async function saveCourseDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await courseRequest(selected.course.id, {
        method: 'PATCH',
        body: JSON.stringify({ title: editCourseTitle, description: editCourseDescription }),
      });
      await loadStudio(selected.course.id);
      setNotice('Course details saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save course details.'); }
    finally { setBusy(false); }
  }

  async function createDraftVersion() {
    if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await courseRequest<{ alreadyExists: boolean }>(selected.course.id + '/draft', {
        method: 'POST', body: '{}',
      });
      await loadCourses(); await loadStudio(selected.course.id);
      setNotice(result.alreadyExists
        ? 'The existing editable draft is open. Published learners remain on their original version.'
        : 'Editable version created with a copy of the course outline, lesson materials, quizzes, and rubrics.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create an editable version.'); }
    finally { setBusy(false); }
  }

  async function addTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setError('');
    try {
      await courseRequest(selected.course.id + '/topics', {
        method: 'POST',
        body: JSON.stringify({ title: topicTitle, description: topicDescription }),
      });
      setTopicTitle(''); setTopicDescription('');
      await loadStudio(selected.course.id); setNotice('Topic added.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add topic.'); }
    finally { setBusy(false); }
  }

  async function saveTopic(event: FormEvent<HTMLFormElement>, topicId: string) {
    event.preventDefault(); if (!selected) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setNotice('');
    try {
      await courseRequest(selected.course.id + '/topics/' + topicId, {
        method: 'PATCH',
        body: JSON.stringify({
          title: String(form.get('title') ?? ''),
          description: String(form.get('description') ?? ''),
        }),
      });
      await loadStudio(selected.course.id); setNotice('Topic changes saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save topic.'); }
    finally { setBusy(false); }
  }

  async function addLesson(event: FormEvent<HTMLFormElement>, topicId: string) {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      let contentUrl: string | null = null;
      if (lessonType === 'video' || lessonType === 'file') {
        if (!lessonFile) throw new Error('Choose a file to upload.');
        contentUrl = await uploadMedia(selected.course.id, lessonFile, lessonType);
      } else if (lessonType === 'external') {
        contentUrl = lessonUrl.trim() || null;
      }
      await courseRequest(selected.course.id + '/topics/' + topicId + '/lessons', {
        method: 'POST',
        body: JSON.stringify({
          title: lessonTitle,
          summary: lessonSummary,
          body: lessonType === 'text' ? lessonBody : '',
          contentUrl,
          estimatedMinutes: Number(lessonMinutes),
          contentType: lessonType,
        }),
      });
      setLessonTitle(''); setLessonSummary(''); setLessonBody(''); setLessonUrl('');
      setLessonFile(null);
      await loadStudio(selected.course.id); setNotice('Lesson added.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add lesson.'); }
    finally { setBusy(false); }
  }

  async function saveLesson(event: FormEvent<HTMLFormElement>, topicId: string, lessonId: string) {
    event.preventDefault(); if (!selected) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setNotice('');
    try {
      const contentType = String(form.get('contentType')) as EditableLessonType;
      const selectedFile = form.get('media');
      let contentUrl = String(form.get('contentUrl') ?? '').trim();
      if (selectedFile instanceof File && selectedFile.size > 0) {
        if (contentType !== 'video' && contentType !== 'file') {
          throw new Error('Choose Video or PDF as the content type before uploading a file.');
        }
        contentUrl = await uploadMedia(selected.course.id, selectedFile, contentType);
      }
      await courseRequest(selected.course.id + '/topics/' + topicId + '/lessons/' + lessonId, {
        method: 'PATCH',
        body: JSON.stringify({
          title: String(form.get('title') ?? ''),
          summary: String(form.get('summary') ?? ''),
          body: String(form.get('body') ?? ''),
          contentUrl: contentUrl || null,
          contentType,
          estimatedMinutes: String(form.get('estimatedMinutes') ?? '') || null,
        }),
      });
      await loadStudio(selected.course.id); setNotice('Lesson changes saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save lesson.'); }
    finally { setBusy(false); }
  }

  async function publishCourse() {
    if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await courseRequest(selected.course.id + '/publish', { method: 'POST', body: '{}' });
      await loadCourses(); await loadStudio(selected.course.id);
      setNotice('Published. Learners can find this version in the catalog.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not publish course.'); }
    finally { setBusy(false); }
  }

  if (loading) return <main className="studio-loading">Checking instructor access…</main>;

  return (
    <main className="studio-shell">
      <header className="workspace-header">
        <Link className="brand" href="/workspace"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <div className="studio-header-actions"><Link className="quiet-link" href="/catalog">Learner catalog</Link><span className="studio-user">{user?.displayName}</span></div>
      </header>
      <section className="studio-heading">
        <p className="eyebrow">Instructor workspace</p>
        <h1>Build a course learners can follow.</h1>
        <p>Edit draft content, upload course resources, and publish a new version without changing learners already enrolled in an older version.</p>
      </section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {notice && <p className="studio-message studio-success" role="status">{notice}</p>}
      <div className="studio-grid">
        <aside className="studio-sidebar">
          <div className="studio-section-title"><div><p className="eyebrow">Your courses</p><h2>Course studio</h2></div><span>{courses.length}</span></div>
          <div className="studio-course-list">
            {courses.map((course) => (
              <button key={course.id} className={'studio-course-choice' + (selected?.course.id === course.id ? ' is-selected' : '')} onClick={() => loadStudio(course.id).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not open course.'))} type="button">
                <span>{course.slug}</span><strong>{course.visibility === 'public' ? 'Published' : 'Draft / private'}</strong>
              </button>
            ))}
            {courses.length === 0 && <p className="studio-empty-small">No courses yet. Create the first one below.</p>}
          </div>
          <form className="studio-form studio-create-form" onSubmit={createCourse}>
            <h3>Create a course</h3>
            <label className="field"><span>Course title</span><input value={courseTitle} onChange={(event) => setCourseTitle(event.target.value)} maxLength={220} required placeholder="Foundations of Data Literacy"/></label>
            <label className="field"><span>Description</span><textarea value={courseDescription} onChange={(event) => setCourseDescription(event.target.value)} maxLength={10000} rows={3} placeholder="What will learners understand?"/></label>
            <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create draft course'} <span>↗</span></button>
          </form>
        </aside>
        <section className="studio-editor">
          {!selected ? (
            <div className="studio-empty-state"><span className="workspace-progress-number">01</span><h2>Your next course starts here.</h2><p>Create a draft course, then add topics, lessons, videos, and PDFs. Publishing requires real lesson content.</p></div>
          ) : (
            <>
              <div className="studio-course-heading">
                <div><p className="eyebrow">{selected.version.status === 'published' ? 'Published course' : 'Editable draft'} · Version {selected.version.versionNumber}</p><h2>{selected.version.title}</h2><p>{selected.version.description || 'No description added.'}</p></div>
                <span className={'studio-status ' + selected.version.status}>{selected.version.status}</span>
              </div>
              {selected.version.status === 'published' ? (
                <div className="studio-publish">
                  <div><strong>This version is read-only.</strong><p>Create a new draft to edit the course. Learners enrolled in this version keep their existing content and progress.</p></div>
                  <button className="auth-submit publish-button" type="button" onClick={createDraftVersion} disabled={busy}>{busy ? 'Preparing draft…' : 'Create editable version'} <span>↗</span></button>
                </div>
              ) : (
                <>
                  <form className="studio-form studio-course-details-form" onSubmit={saveCourseDetails}>
                    <div><p className="eyebrow">Course details</p><h3>Edit course information</h3></div>
                    <label className="field"><span>Course title</span><input value={editCourseTitle} onChange={(event) => setEditCourseTitle(event.target.value)} maxLength={220} required /></label>
                    <label className="field"><span>Description</span><textarea value={editCourseDescription} onChange={(event) => setEditCourseDescription(event.target.value)} maxLength={10000} rows={3} /></label>
                    <button className="quiet-button" type="submit" disabled={busy}>Save course details</button>
                  </form>
                  <form className="studio-form studio-topic-form" onSubmit={addTopic}>
                    <div><p className="eyebrow">Structure</p><h3>Add a topic</h3></div>
                    <label className="field"><span>Topic title</span><input value={topicTitle} onChange={(event) => setTopicTitle(event.target.value)} maxLength={220} required placeholder="Getting started"/></label>
                    <label className="field"><span>Description</span><input value={topicDescription} onChange={(event) => setTopicDescription(event.target.value)} maxLength={10000} placeholder="Optional overview"/></label>
                    <button className="quiet-button" type="submit" disabled={busy}>Add topic</button>
                  </form>
                </>
              )}
              <div className="assessment-editor-link-row">
                <Link className="quiet-link" href={'/instructor/courses/' + selected.course.id + '/assessments'}>Manage quizzes and assignments ↗</Link>
              </div>
              <div className="studio-topic-list">
                {selected.topics.map((topic) => (
                  <article className="studio-topic" key={topic.id}>
                    <div className="studio-topic-title"><div><span>TOPIC {String(topic.position).padStart(2, '0')}</span><h3>{topic.title}</h3>{topic.description && <p>{topic.description}</p>}</div><span>{topic.lessons.length} lessons</span></div>
                    {selected.version.status === 'draft' && (
                      <form className="studio-form" onSubmit={(event) => saveTopic(event, topic.id)}>
                        <label className="field"><span>Topic title</span><input name="title" defaultValue={topic.title} maxLength={220} required /></label>
                        <label className="field"><span>Description</span><input name="description" defaultValue={topic.description ?? ''} maxLength={10000} /></label>
                        <button className="quiet-button" type="submit" disabled={busy}>Save topic</button>
                      </form>
                    )}
                    {topic.lessons.map((lesson) => (
                      <div className="studio-lesson-row" key={lesson.id}>
                        <span className="lesson-index">{String(lesson.position).padStart(2, '0')}</span>
                        <div className="studio-lesson-edit">
                          <strong>{lesson.title}</strong>
                          <p>{lesson.estimatedMinutes || '—'} min · {lesson.contentType}</p>
                          {selected.version.status === 'draft' && (
                            <details className="studio-lesson-details">
                              <summary>Edit lesson and material</summary>
                              <form className="studio-form studio-lesson-form" onSubmit={(event) => saveLesson(event, topic.id, lesson.id)}>
                                <label className="field"><span>Lesson title</span><input name="title" defaultValue={lesson.title} maxLength={220} required /></label>
                                <label className="field"><span>Summary</span><input name="summary" defaultValue={lesson.summary ?? ''} maxLength={10000} /></label>
                                <label className="field"><span>Content type</span><select name="contentType" defaultValue={lesson.contentType}><option value="text">Text lesson</option><option value="video">Video</option><option value="file">PDF document</option><option value="external">External resource link</option></select></label>
                                <label className="field"><span>Text content (used for text lessons)</span><textarea name="body" defaultValue={lesson.body ?? ''} rows={4} /></label>
                                <label className="field"><span>Existing resource URL (or replace it with a new upload)</span><input name="contentUrl" type="url" defaultValue={lesson.contentUrl ?? ''} placeholder="https://…" /></label>
                                <label className="field"><span>Upload replacement video or PDF</span><input name="media" type="file" accept="application/pdf,video/mp4,video/webm,video/quicktime" /></label>
                                <label className="field duration-field"><span>Estimated minutes</span><input name="estimatedMinutes" type="number" min={1} max={1440} defaultValue={lesson.estimatedMinutes ?? 8} /></label>
                                <button className="quiet-button" type="submit" disabled={busy}>Save lesson</button>
                              </form>
                            </details>
                          )}
                        </div>
                      </div>
                    ))}
                    {selected.version.status === 'draft' && (
                      <form className="studio-form studio-lesson-form" onSubmit={(event) => addLesson(event, topic.id)}>
                        <p className="eyebrow">Add a lesson</p>
                        <label className="field"><span>Lesson title</span><input value={lessonTitle} onChange={(event) => setLessonTitle(event.target.value)} maxLength={220} required placeholder="What is data literacy?"/></label>
                        <label className="field"><span>Summary</span><input value={lessonSummary} onChange={(event) => setLessonSummary(event.target.value)} maxLength={10000} placeholder="Optional summary"/></label>
                        <label className="field"><span>Content type</span><select value={lessonType} onChange={(event) => { setLessonType(event.target.value as EditableLessonType); setLessonFile(null); }}><option value="text">Text lesson</option><option value="video">Video lesson</option><option value="file">PDF document</option><option value="external">External resource link</option></select></label>
                        {lessonType === 'text' && <label className="field"><span>Lesson content</span><textarea value={lessonBody} onChange={(event) => setLessonBody(event.target.value)} rows={4} required placeholder="Write the lesson content learners will read."/></label>}
                        {lessonType === 'external' && <label className="field"><span>Resource URL</span><input type="url" value={lessonUrl} onChange={(event) => setLessonUrl(event.target.value)} required placeholder="https://…"/></label>}
                        {(lessonType === 'video' || lessonType === 'file') && <label className="field"><span>{lessonType === 'video' ? 'Upload video (MP4, WebM, or MOV; up to 500 MB)' : 'Upload PDF (up to 50 MB)'}</span><input type="file" accept={lessonType === 'file' ? 'application/pdf,.pdf' : 'video/mp4,video/webm,video/quicktime'} onChange={(event) => setLessonFile(event.target.files?.[0] ?? null)} required /></label>}
                        <label className="field duration-field"><span>Estimated minutes</span><input type="number" min={1} max={1440} value={lessonMinutes} onChange={(event) => setLessonMinutes(event.target.value)}/></label>
                        <button className="quiet-button" type="submit" disabled={busy}>{busy ? 'Saving / uploading…' : 'Add lesson to ' + topic.title}</button>
                      </form>
                    )}
                  </article>
                ))}
              </div>
              {selected.version.status === 'draft' && (
                <div className="studio-publish">
                  <div><strong>Ready to publish?</strong><p>Publishing makes this version available in the learner catalog. The previous published version remains unchanged.</p></div>
                  <button className="auth-submit publish-button" onClick={publishCourse} disabled={busy || selected.topics.length === 0 || selected.topics.every((topic) => topic.lessons.length === 0)}>{busy ? 'Publishing…' : 'Publish course'} <span>↗</span></button>
                </div>
              )}
              {selected.version.status === 'published' && <p className="studio-message studio-success">Published and visible in the <Link href="/catalog">learner catalog</Link>.</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
