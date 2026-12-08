'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';
import { assessmentRequest } from '@/lib/assessment-api';

type QueueItem = {
  attemptId: string;
  attemptNumber: number;
  submittedAt: string | null;
  status: 'submitted' | 'graded';
  learnerName: string;
  assessmentTitle: string;
  submissionStatus: string;
};
type RubricCriterion = { id: string; name: string; description: string | null; maxPoints: string; position: number };
type ReviewDetail = {
  submission: { attemptId: string; learnerName: string; assessmentTitle: string; bodyText: string | null; status: string; attemptNumber: number };
  rubric: RubricCriterion[];
};

export default function AssessorCourseQueuePage() {
  const params = useParams<{ courseId: string }>();
  const courseId = params.courseId;
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selected, setSelected] = useState<ReviewDetail | null>(null);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadQueue() {
    const result = await assessmentRequest<{ submissions: QueueItem[] }>('courses/' + encodeURIComponent(courseId) + '/submissions');
    setQueue(result.submissions);
  }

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
          const result = await assessmentRequest<{ submissions: QueueItem[] }>('courses/' + encodeURIComponent(courseId) + '/submissions');
          if (active) setQueue(result.submissions);
        } catch (reason) {
          if (active) setError(reason instanceof Error ? reason.message : 'Could not load this grading queue.');
        }
      }).catch(() => {
        if (active) router.replace('/login?next=' + encodeURIComponent('/assessor/courses/' + courseId));
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [courseId, router]);

  async function openSubmission(attemptId: string) {
    setDetailLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await assessmentRequest<ReviewDetail>(
        'courses/' + encodeURIComponent(courseId) + '/submissions/' + encodeURIComponent(attemptId),
      );
      setSelected(result);
      setScores(Object.fromEntries(result.rubric.map((item) => [item.id, '0'])));
      setComments(Object.fromEntries(result.rubric.map((item) => [item.id, ''])));
      setFeedback('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open this submission.');
    } finally {
      setDetailLoading(false);
    }
  }

  async function gradeSubmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await assessmentRequest(
        'courses/' + encodeURIComponent(courseId) + '/attempts/' + encodeURIComponent(selected.submission.attemptId) + '/grade',
        {
          method: 'POST',
          body: JSON.stringify({
            feedback,
            rubricScores: selected.rubric.map((criterion) => ({
              criterionId: criterion.id,
              awardedPoints: Number(scores[criterion.id]),
              assessorComment: comments[criterion.id] ?? '',
            })),
          }),
        },
      );
      await loadQueue();
      await openSubmission(selected.submission.attemptId);
      setNotice('Grade and feedback saved. The learner can now see the result.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this grade.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <main className="studio-loading">Checking assessor access…</main>;

  return (
    <main className="catalog-shell assessment-admin-shell">
      <header className="workspace-header">
        <Link className="brand" href="/assessor"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <div className="studio-header-actions"><Link className="quiet-link" href="/workspace">My workspace</Link><span className="studio-user">{user?.displayName}</span></div>
      </header>
      <section className="catalog-heading">
        <p className="eyebrow">Assessor queue</p>
        <h1>Written assignment reviews.</h1>
        <p>Review submitted learner work, award rubric points, and return feedback.</p>
      </section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {notice && <p className="studio-message studio-success" role="status">{notice}</p>}
      <div className="assessment-review-layout">
        <aside className="studio-sidebar">
          <div className="studio-section-title"><div><p className="eyebrow">Submissions</p><h2>Review queue</h2></div><span>{queue.length}</span></div>
          {queue.length === 0 ? <p className="studio-empty-small">No assignment submissions are waiting for review.</p> : (
            <div className="assessment-list">
              {queue.map((item) => (
                <button type="button" className={'assessment-queue-item' + (selected?.submission.attemptId === item.attemptId ? ' is-selected' : '')} key={item.attemptId} onClick={() => openSubmission(item.attemptId)}>
                  <span className="learning-card-top"><span>{item.status}</span><span>Attempt {item.attemptNumber}</span></span>
                  <strong>{item.assessmentTitle}</strong>
                  <small>{item.learnerName}</small>
                </button>
              ))}
            </div>
          )}
        </aside>
        <section className="studio-editor assessment-review-panel">
          {detailLoading ? <p className="catalog-empty">Loading learner submission…</p> : !selected ? (
            <div className="studio-empty-state"><span className="workspace-progress-number">01</span><h2>Choose a submission.</h2><p>Its written response and grading rubric will appear here.</p></div>
          ) : (
            <>
              <div className="studio-course-heading"><div><p className="eyebrow">Learner · {selected.submission.learnerName}</p><h2>{selected.submission.assessmentTitle}</h2><p>Attempt {selected.submission.attemptNumber} · {selected.submission.status}</p></div><span className="studio-status">{selected.submission.status}</span></div>
              <div className="assessment-submission-body"><p className="eyebrow">Submitted work</p><div>{selected.submission.bodyText || 'No written response.'}</div></div>
              <form className="studio-form assessment-grading-form" onSubmit={gradeSubmission}>
                <p className="eyebrow">Rubric scoring</p>
                {selected.rubric.map((criterion) => (
                  <div className="assessment-grade-criterion" key={criterion.id}>
                    <div><strong>{criterion.name}</strong><span>Maximum: {criterion.maxPoints}</span>{criterion.description && <p>{criterion.description}</p>}</div>
                    <label className="field"><span>Points awarded</span><input type="number" min="0" max={criterion.maxPoints} step="0.01" value={scores[criterion.id] ?? '0'} onChange={(event) => setScores((current) => ({ ...current, [criterion.id]: event.target.value }))} required/></label>
                    <label className="field"><span>Criterion comment</span><textarea rows={2} maxLength={4000} value={comments[criterion.id] ?? ''} onChange={(event) => setComments((current) => ({ ...current, [criterion.id]: event.target.value }))}/></label>
                  </div>
                ))}
                <label className="field"><span>Overall feedback</span><textarea rows={4} maxLength={20000} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="Summarize strengths and areas to improve."/></label>
                <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Saving grade…' : selected.submission.status === 'graded' ? 'Save grading revision ↗' : 'Submit grade and feedback ↗'}</button>
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
