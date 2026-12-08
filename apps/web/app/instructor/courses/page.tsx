'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';
import { courseRequest, type CourseStudio, type CourseSummary } from '@/lib/course-api';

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
  const [topicTitle, setTopicTitle] = useState('');
  const [topicDescription, setTopicDescription] = useState('');
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonSummary, setLessonSummary] = useState('');
  const [lessonBody, setLessonBody] = useState('');
  const [lessonMinutes, setLessonMinutes] = useState('8');

  const loadStudio = useCallback(async (id: string) => {
    setSelected(await courseRequest<CourseStudio>(id + '/studio'));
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

  async function createCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await courseRequest<{ course: { id: string } }>('', {
        method: 'POST', body: JSON.stringify({ title: courseTitle, description: courseDescription }),
      });
      setCourseTitle(''); setCourseDescription('');
      await loadCourses(); await loadStudio(result.course.id);
      setNotice('Draft created. Add a topic and lesson, then publish.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create course.'); }
    finally { setBusy(false); }
  }

  async function addTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setError('');
    try {
      await courseRequest(selected.course.id + '/topics', { method: 'POST', body: JSON.stringify({ title: topicTitle, description: topicDescription }) });
      setTopicTitle(''); setTopicDescription('');
      await loadStudio(selected.course.id); setNotice('Topic added.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not add topic.'); }
    finally { setBusy(false); }
  }

  async function addLesson(event: FormEvent<HTMLFormElement>, topicId: string) {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setError('');
    try {
      await courseRequest(selected.course.id + '/topics/' + topicId + '/lessons', {
        method: 'POST',
        body: JSON.stringify({ title: lessonTitle, summary: lessonSummary, body: lessonBody, estimatedMinutes: Number(lessonMinutes), contentType: 'text' }),
      });
      setLessonTitle(''); setLessonSummary(''); setLessonBody('');
      await loadStudio(selected.course.id); setNotice('Lesson added.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not add lesson.'); }
    finally { setBusy(false); }
  }

  async function publishCourse() {
    if (!selected) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await courseRequest(selected.course.id + '/publish', { method: 'POST', body: '{}' });
      await loadCourses(); await loadStudio(selected.course.id);
      setNotice('Published. Learners can now find this course in the catalog.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not publish course.'); }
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
        <p>Create a course, organize it into topics, add lesson content, and publish it to the learner catalog.</p>
      </section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {notice && <p className="studio-message studio-success" role="status">{notice}</p>}
      <div className="studio-grid">
        <aside className="studio-sidebar">
          <div className="studio-section-title"><div><p className="eyebrow">Your courses</p><h2>Course studio</h2></div><span>{courses.length}</span></div>
          <div className="studio-course-list">
            {courses.map((course) => (
              <button key={course.id} className={'studio-course-choice' + (selected?.course.id === course.id ? ' is-selected' : '')} onClick={() => loadStudio(course.id).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not open course.'))} type="button">
                <span>{course.slug}</span><strong>{course.visibility === 'public' ? 'Published' : 'Draft / private'}</strong>
              </button>
            ))}
            {courses.length === 0 && <p className="studio-empty-small">No courses yet. Create the first one below.</p>}
          </div>
          <form className="studio-form studio-create-form" onSubmit={createCourse}>
            <h3>Create a course</h3>
            <label className="field"><span>Course title</span><input value={courseTitle} onChange={(e) => setCourseTitle(e.target.value)} maxLength={220} required placeholder="Foundations of Data Literacy"/></label>
            <label className="field"><span>Description</span><textarea value={courseDescription} onChange={(e) => setCourseDescription(e.target.value)} maxLength={10000} rows={3} placeholder="What will learners understand?"/></label>
            <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create draft course'} <span>↗</span></button>
          </form>
        </aside>
        <section className="studio-editor">
          {!selected ? (
            <div className="studio-empty-state"><span className="workspace-progress-number">01</span><h2>Your next course starts here.</h2><p>Create a draft course, then add topics and lessons. Publishing requires real lesson content.</p></div>
          ) : (
            <>
              <div className="studio-course-heading">
                <div><p className="eyebrow">{selected.version.status === 'published' ? 'Published course' : 'Draft course'}</p><h2>{selected.version.title}</h2><p>{selected.version.description || 'No description added.'}</p></div>
                <span className={'studio-status ' + selected.version.status}>{selected.version.status}</span>
              </div>
              {selected.version.status === 'published' && (
                <div className="assessment-editor-link-row">
                  <Link className="quiet-link" href={'/instructor/courses/' + selected.course.id + '/assessments'}>Manage quizzes and assignments ↗</Link>
                </div>
              )}
              {selected.version.status === 'draft' && (
                <form className="studio-form studio-topic-form" onSubmit={addTopic}>
                  <div><p className="eyebrow">Structure</p><h3>Add a topic</h3></div>
                  <label className="field"><span>Topic title</span><input value={topicTitle} onChange={(e) => setTopicTitle(e.target.value)} maxLength={220} required placeholder="Getting started"/></label>
                  <label className="field"><span>Description</span><input value={topicDescription} onChange={(e) => setTopicDescription(e.target.value)} maxLength={10000} placeholder="Optional overview"/></label>
                  <button className="quiet-button" type="submit" disabled={busy}>Add topic</button>
                </form>
              )}
              <div className="studio-topic-list">
                {selected.topics.map((topic) => (
                  <article className="studio-topic" key={topic.id}>
                    <div className="studio-topic-title"><div><span>TOPIC {String(topic.position).padStart(2, '0')}</span><h3>{topic.title}</h3>{topic.description && <p>{topic.description}</p>}</div><span>{topic.lessons.length} lessons</span></div>
                    {topic.lessons.map((lesson) => <div className="studio-lesson-row" key={lesson.id}><span className="lesson-index">{String(lesson.position).padStart(2, '0')}</span><div><strong>{lesson.title}</strong><p>{lesson.estimatedMinutes || '—'} min · {lesson.contentType}</p></div></div>)}
                    {selected.version.status === 'draft' && (
                      <form className="studio-form studio-lesson-form" onSubmit={(e) => addLesson(e, topic.id)}>
                        <p className="eyebrow">Add a lesson</p>
                        <label className="field"><span>Lesson title</span><input value={lessonTitle} onChange={(e) => setLessonTitle(e.target.value)} maxLength={220} required placeholder="What is data literacy?"/></label>
                        <label className="field"><span>Summary</span><input value={lessonSummary} onChange={(e) => setLessonSummary(e.target.value)} maxLength={10000} placeholder="Optional summary"/></label>
                        <label className="field"><span>Lesson content</span><textarea value={lessonBody} onChange={(e) => setLessonBody(e.target.value)} rows={4} required placeholder="Write the lesson content learners will read."/></label>
                        <label className="field duration-field"><span>Estimated minutes</span><input type="number" min={1} max={1440} value={lessonMinutes} onChange={(e) => setLessonMinutes(e.target.value)}/></label>
                        <button className="quiet-button" type="submit" disabled={busy}>Add lesson to {topic.title}</button>
                      </form>
                    )}
                  </article>
                ))}
              </div>
              {selected.version.status === 'draft' && (
                <div className="studio-publish"><div><strong>Ready to publish?</strong><p>Publishing makes this version public in the learner catalog. This draft becomes read-only.</p></div><button className="auth-submit publish-button" onClick={publishCourse} disabled={busy || selected.topics.length === 0 || selected.topics.every((t) => t.lessons.length === 0)}>{busy ? 'Publishing…' : 'Publish course'} <span>↗</span></button></div>
              )}
              {selected.version.status === 'published' && <p className="studio-message studio-success">Published and visible in the <Link href="/catalog">learner catalog</Link>.</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
