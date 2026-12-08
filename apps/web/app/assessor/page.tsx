'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';
import { assessmentRequest } from '@/lib/assessment-api';

type AssessorCourse = { id: string; slug: string; visibility: string; title: string; versionNumber: number };

export default function AssessorDashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [courses, setCourses] = useState<AssessorCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    authRequest<{ user: AuthUser }>('me')
      .then(async (session) => {
        if (!active) return;
        if (!session.user.roles.some((role) => ['assessor', 'administrator'].includes(role))) {
          router.replace('/workspace');
          return;
        }
        setUser(session.user);
        try {
          const result = await assessmentRequest<{ courses: AssessorCourse[] }>('assessor/courses');
          if (active) setCourses(result.courses);
        } catch (reason) {
          if (active) setError(reason instanceof Error ? reason.message : 'Could not load assigned courses.');
        }
      }).catch(() => {
        if (active) router.replace('/login?next=' + encodeURIComponent('/assessor'));
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [router]);

  if (loading) return <main className="studio-loading">Checking assessor access…</main>;

  return (
    <main className="catalog-shell assessment-admin-shell">
      <header className="workspace-header">
        <Link className="brand" href="/workspace"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <span className="studio-user">{user?.displayName}</span>
      </header>
      <section className="catalog-heading">
        <p className="eyebrow">Assessor workspace</p>
        <h1>Review learner submissions.</h1>
        <p>Choose a course you are assigned to assess. Only authorized assessors can access written submissions and grade records.</p>
      </section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {courses.length === 0 ? (
        <div className="catalog-empty-state"><span className="workspace-progress-number">00</span><h2>No assigned courses.</h2><p>Your course administrator must add you as an assessor before submissions can be reviewed.</p></div>
      ) : (
        <div className="catalog-grid">
          {courses.map((course) => (
            <Link className="catalog-card" href={'/assessor/courses/' + course.id} key={course.id}>
              <div className="catalog-card-top"><span>COURSE · VERSION {course.versionNumber}</span><span>↗</span></div>
              <h2>{course.title}</h2>
              <p>Open the grading queue for this course and review written assignments.</p>
              <div className="catalog-card-footer"><span>{course.visibility}</span><strong>Open review queue</strong></div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
