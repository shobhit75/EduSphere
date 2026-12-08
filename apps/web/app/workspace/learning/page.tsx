'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { learningRequest, type LearningEnrollment } from '@/lib/learning-api';

export default function MyLearningPage() {
  const router = useRouter();
  const [enrollments, setEnrollments] = useState<LearningEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    learningRequest<{ enrollments: LearningEnrollment[] }>('enrollments')
      .then((result) => { if (active) setEnrollments(result.enrollments); })
      .catch((reason: unknown) => {
        if (!active) return;
        const message = reason instanceof Error ? reason.message : 'Could not load your courses.';
        if (/sign in is required|session is invalid|session has expired/i.test(message)) {
          router.replace('/login?next=' + encodeURIComponent('/workspace/learning'));
          return;
        }
        setError(message);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [router]);

  const completedCourses = enrollments.filter((item) => item.status === 'completed').length;
  const completedLessons = enrollments.reduce((sum, item) => sum + item.progress.completedLessons, 0);

  return (
    <main className="catalog-shell learning-shell">
      <header className="workspace-header">
        <Link className="brand" href="/"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <div className="studio-header-actions"><Link className="quiet-link" href="/catalog">Browse courses</Link><Link className="quiet-link" href="/workspace">My workspace</Link></div>
      </header>
      <section className="catalog-heading">
        <p className="eyebrow">Learner dashboard</p>
        <h1>Your learning, in one place.</h1>
        <p>Continue enrolled courses and see lesson completion saved to your account.</p>
      </section>
      {error && <div className="studio-message studio-error" role="alert">{error} <Link href="/login">Sign in</Link></div>}
      {loading ? <p className="catalog-empty">Loading your enrolled courses…</p> : enrollments.length === 0 ? (
        <div className="catalog-empty-state">
          <span className="workspace-progress-number">00</span>
          <h2>Your learning list is empty.</h2>
          <p>Enroll in a published course to get a personal course room and saved progress.</p>
          <Link className="primary-link" href="/catalog">Explore published courses ↗</Link>
        </div>
      ) : (
        <>
          <div className="learning-stats">
            <div><span>ENROLLED COURSES</span><strong>{enrollments.length}</strong></div>
            <div><span>COMPLETED COURSES</span><strong>{completedCourses}</strong></div>
            <div><span>LESSONS COMPLETED</span><strong>{completedLessons}</strong></div>
          </div>
          <div className="learning-course-grid">
            {enrollments.map((item) => (
              <article className="learning-course-card" key={item.id}>
                <div className="learning-card-top"><span>VERSION {item.course.versionNumber}</span><span className={item.status === 'completed' ? 'learning-complete' : ''}>{item.status === 'completed' ? 'COMPLETED' : 'IN PROGRESS'}</span></div>
                <h2>{item.course.title}</h2>
                <p>{item.course.description || 'Continue your course lessons and track your progress.'}</p>
                <div className="learning-progress-track" role="progressbar" aria-label={'Course progress for ' + item.course.title} aria-valuenow={item.progress.percentage} aria-valuemin={0} aria-valuemax={100}><span style={{ width: item.progress.percentage + '%' }} /></div>
                <div className="learning-progress-label"><strong>{item.progress.percentage}% complete</strong><span>{item.progress.completedLessons} / {item.progress.totalLessons} lessons</span></div>
                <Link className="primary-link" href={'/learn/' + item.id}>{item.status === 'completed' ? 'Review course' : 'Continue learning'} ↗</Link>
              </article>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
