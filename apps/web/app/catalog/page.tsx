'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { courseRequest, type CourseCatalogItem } from '@/lib/course-api';

export default function CatalogPage() {
  const [courses, setCourses] = useState<CourseCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    courseRequest<{ courses: CourseCatalogItem[] }>('catalog')
      .then((r) => { if (active) setCourses(r.courses); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Could not load catalog.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return (
    <main className="catalog-shell">
      <header className="workspace-header"><Link className="brand" href="/"><span className="brand-mark">E</span><span>EduSphere</span></Link><div className="studio-header-actions"><Link className="quiet-link" href="/workspace">My workspace</Link><Link className="header-register" href="/login">Sign in ↗</Link></div></header>
      <section className="catalog-heading"><p className="eyebrow">Published learning</p><h1>Find your next course.</h1><p>Browse courses instructors have published. Only public, published course versions appear here.</p></section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {loading ? <p className="catalog-empty">Loading published courses…</p> : courses.length === 0 ? (
        <div className="catalog-empty-state"><span className="workspace-progress-number">00</span><h2>No published courses yet.</h2><p>Courses will appear when instructors publish topics and real lesson content.</p><Link className="primary-link" href="/login">Sign in to EduSphere ↗</Link></div>
      ) : (
        <div className="catalog-grid">{courses.map((course) => <Link className="catalog-card" href={'/catalog/' + course.slug} key={course.id}><div className="catalog-card-top"><span>COURSE · VERSION {course.versionNumber}</span><span>↗</span></div><h2>{course.title}</h2><p>{course.description || 'Explore the lessons and learning outcomes in this course.'}</p><div className="catalog-card-footer"><span>By {course.instructorName}</span><strong>Explore course</strong></div></Link>)}</div>
      )}
    </main>
  );
}
