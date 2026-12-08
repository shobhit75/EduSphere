'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { courseRequest, type PublicCourseDetail } from '@/lib/course-api';

export default function PublishedCoursePage() {
  const params = useParams<{ slug: string }>();
  const [detail, setDetail] = useState<PublicCourseDetail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    courseRequest<PublicCourseDetail>('catalog/' + encodeURIComponent(params.slug))
      .then((r) => { if (active) setDetail(r); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Could not load course.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [params.slug]);
  if (loading) return <main className="catalog-shell"><p className="catalog-empty">Loading course…</p></main>;
  if (error || !detail) return <main className="catalog-shell"><Link className="back-home" href="/catalog">← Back to catalog</Link><p className="studio-message studio-error">{error || 'Course not found.'}</p></main>;
  const lessonCount = detail.topics.reduce((sum, topic) => sum + topic.lessons.length, 0);
  return (
    <main className="catalog-shell">
      <header className="workspace-header"><Link className="brand" href="/"><span className="brand-mark">E</span><span>EduSphere</span></Link><Link className="quiet-link" href="/catalog">Browse courses</Link></header>
      <section className="catalog-detail-heading"><p className="eyebrow">Published course · Version {detail.course.versionNumber}</p><h1>{detail.course.title}</h1><p>{detail.course.description || 'Explore the course topics and lessons below.'}</p><div className="catalog-detail-meta"><span>Instructor: {detail.course.instructorName}</span><span>{detail.topics.length} topics</span><span>{lessonCount} lessons</span></div><Link className="primary-link" href="/register">Create a learner account ↗</Link></section>
      <section className="catalog-detail-content"><p className="eyebrow">Course outline</p><h2>What you will learn</h2>
        {detail.topics.map((topic) => <article className="catalog-topic" key={topic.id}><div className="catalog-topic-heading"><div><span>TOPIC {String(topic.position).padStart(2, '0')}</span><h3>{topic.title}</h3></div><span>{topic.lessons.length} lessons</span></div>{topic.description && <p>{topic.description}</p>}{topic.lessons.map((lesson) => <div className="catalog-lesson" key={lesson.id}><div><strong>{lesson.title}</strong>{lesson.summary && <p>{lesson.summary}</p>}</div><span>{lesson.estimatedMinutes ? lesson.estimatedMinutes + ' min' : lesson.contentType}</span></div>)}</article>)}
      </section>
    </main>
  );
}
