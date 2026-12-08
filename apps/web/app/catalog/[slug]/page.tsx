'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { courseRequest, type PublicCourseDetail } from '@/lib/course-api';
import { learningRequest } from '@/lib/learning-api';

export default function PublishedCoursePage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const [detail, setDetail] = useState<PublicCourseDetail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [enrollError, setEnrollError] = useState('');
  useEffect(() => {
    let active = true;
    courseRequest<PublicCourseDetail>('catalog/' + encodeURIComponent(params.slug))
      .then((r) => { if (active) setDetail(r); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Could not load course.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params.slug]);
  async function enroll() {
    if (!detail) return;
    setEnrolling(true);
    setEnrollError('');
    try {
      const result = await learningRequest<{ enrollment: { id: string } }>(
        'courses/' + encodeURIComponent(detail.course.id) + '/enroll',
        { method: 'POST', body: '{}' },
      );
      router.push('/learn/' + result.enrollment.id);
    } catch (reason) {
      setEnrollError(reason instanceof Error ? reason.message : 'Could not enroll in this course.');
    } finally {
      setEnrolling(false);
    }
  }

  if (loading) return <main className="catalog-shell"><p className="catalog-empty">Loading course…</p></main>;
  if (error || !detail) return <main className="catalog-shell"><Link className="back-home" href="/catalog">← Back to catalog</Link><p className="studio-message studio-error">{error || 'Course not found.'}</p></main>;
  const lessonCount = detail.topics.reduce((sum, topic) => sum + topic.lessons.length, 0);
  return (
    <main className="catalog-shell">
      <header className="workspace-header"><Link className="brand" href="/"><span className="brand-mark">E</span><span>EduSphere</span></Link><Link className="quiet-link" href="/catalog">Browse courses</Link></header>
      <section className="catalog-detail-heading"><p className="eyebrow">Published course · Version {detail.course.versionNumber}</p><h1>{detail.course.title}</h1><p>{detail.course.description || 'Explore the course topics and lessons below.'}</p><div className="catalog-detail-meta"><span>Instructor: {detail.course.instructorName}</span><span>{detail.topics.length} topics</span><span>{lessonCount} lessons</span></div><div className="catalog-enroll-actions">
        <button className="auth-submit" type="button" onClick={enroll} disabled={enrolling}>{enrolling ? 'Enrolling…' : 'Enroll and start learning ↗'}</button>
        <Link className="quiet-link" href={'/login?next=' + encodeURIComponent('/catalog/' + params.slug)}>Already have an account? Sign in</Link>
      </div>
      {enrollError && <p className="studio-message studio-error" role="alert">{enrollError} <Link href={'/login?next=' + encodeURIComponent('/catalog/' + params.slug)}>Sign in</Link></p>}</section>
      <section className="catalog-detail-content"><p className="eyebrow">Course outline</p><h2>What you will learn</h2>
        {detail.topics.map((topic) => <article className="catalog-topic" key={topic.id}><div className="catalog-topic-heading"><div><span>TOPIC {String(topic.position).padStart(2, '0')}</span><h3>{topic.title}</h3></div><span>{topic.lessons.length} lessons</span></div>{topic.description && <p>{topic.description}</p>}{topic.lessons.map((lesson) => <div className="catalog-lesson" key={lesson.id}><div><strong>{lesson.title}</strong>{lesson.summary && <p>{lesson.summary}</p>}</div><span>{lesson.estimatedMinutes ? lesson.estimatedMinutes + ' min' : lesson.contentType}</span></div>)}</article>)}
      </section>
    </main>
  );
}
