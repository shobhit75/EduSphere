'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { assessmentRequest, type AssessmentAttemptPage } from '@/lib/assessment-api';

type AttemptResult = {
  attempt: AssessmentAttemptPage['attempt'];
  assessment: { title: string; kind: 'quiz' | 'assignment'; passMark: string };
  submission: { bodyText: string | null; status: string } | null;
  grade: {
    totalScore: string;
    maximumScore: string;
    feedback: string | null;
    rubricScores: Array<{ criterionId: string; criterionName: string; awardedPoints: string; maxPoints: string; assessorComment: string | null }>;
  } | null;
};

export default function AssessmentAttemptPage() {
  const params = useParams<{ attemptId: string }>();
  const attemptId = params.attemptId;
  const [page, setPage] = useState<AssessmentAttemptPage | null>(null);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [bodyText, setBodyText] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadResult() {
    setResult(await assessmentRequest<AttemptResult>('attempts/' + encodeURIComponent(attemptId) + '/result'));
  }

  useEffect(() => {
    let active = true;
    assessmentRequest<AssessmentAttemptPage>('attempts/' + encodeURIComponent(attemptId))
      .then(async (data) => {
        if (!active) return;
        setPage(data);
        if (data.attempt.status !== 'in_progress') {
          const saved = await assessmentRequest<AttemptResult>('attempts/' + encodeURIComponent(attemptId) + '/result');
          if (active) setResult(saved);
        }
      })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load this attempt.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attemptId]);

  function toggleAnswer(questionId: string, optionId: string, multiple: boolean) {
    setAnswers((current) => {
      const selected = current[questionId] ?? [];
      if (!multiple) return { ...current, [questionId]: [optionId] };
      return { ...current, [questionId]: selected.includes(optionId) ? selected.filter((id) => id !== optionId) : [...selected, optionId] };
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!page) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = page.attempt.kind === 'quiz'
        ? { answers: page.questions.map((question) => ({ questionId: question.id, optionIds: answers[question.id] ?? [] })) }
        : { bodyText };
      const submitted = await assessmentRequest<{ attempt: AssessmentAttemptPage['attempt'] }>(
        'attempts/' + encodeURIComponent(attemptId) + '/submit',
        { method: 'POST', body: JSON.stringify(payload) },
      );
      setPage((current) => current ? {
        ...current,
        // Submit responses contain persisted attempt columns only. Keep the title,
        // assessment kind, pass mark, and time-limit metadata loaded for the attempt.
        attempt: { ...current.attempt, ...submitted.attempt },
      } : current);
      await loadResult();
      setNotice(page.attempt.kind === 'quiz' ? 'Your quiz has been automatically graded.' : 'Your assignment has been submitted for assessor review.');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Could not submit this attempt.';
      setError(message);
      if (/expired|time limit/i.test(message)) {
        try {
          const refreshed = await assessmentRequest<AssessmentAttemptPage>('attempts/' + encodeURIComponent(attemptId));
          setPage(refreshed);
          if (refreshed.attempt.status !== 'in_progress') await loadResult();
        } catch {
          // The original deadline error is already visible to the learner.
        }
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <main className="catalog-shell"><p className="catalog-empty">Loading assessment…</p></main>;
  if (!page) return <main className="catalog-shell"><p className="studio-message studio-error">{error || 'Assessment attempt not found.'}</p><Link className="back-home" href="/workspace/learning">← My learning</Link></main>;

  const complete = page.attempt.status === 'graded' || page.attempt.status === 'submitted';

  return (
    <main className="catalog-shell assessment-attempt-shell">
      <header className="workspace-header"><Link className="brand" href="/workspace/learning"><span className="brand-mark">E</span><span>EduSphere</span></Link><Link className="quiet-link" href={page ? "/learn/" + page.attempt.enrollmentId : "/workspace/learning"}>Course room</Link></header>
      <section className="catalog-heading">
        <p className="eyebrow">{page.attempt.kind} · Attempt {page.attempt.attemptNumber}</p>
        <h1>{page.attempt.title}</h1>
        <p>{page.attempt.instructions || 'Complete the assessment and submit your work.'}</p>
      </section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {notice && <p className="studio-message studio-success" role="status">{notice}</p>}

      {complete ? (
        <section className="assessment-result-panel">
          {page.attempt.kind === 'quiz' ? (
            <>
              <p className="eyebrow">Quiz result</p>
              <h2>{page.attempt.passed ? 'Passed' : 'Attempt graded'}</h2>
              <p className="assessment-result-score">{page.attempt.score ?? '0'} / {page.attempt.maxScore ?? '0'}</p>
              <p>{page.attempt.passed ? 'You met the pass mark.' : 'Review the course material before your next available attempt.'}</p>
            </>
          ) : (
            <>
              <p className="eyebrow">Assignment submission</p>
              <h2>{page.attempt.status === 'graded' ? 'Graded' : 'Submitted for review'}</h2>
              {result?.submission?.bodyText && <div className="learning-lesson-body">{result.submission.bodyText}</div>}
              {result?.grade ? (
                <>
                  <p className="assessment-result-score">{result.grade.totalScore} / {result.grade.maximumScore}</p>
                  {result.grade.feedback && <p className="assessment-feedback">{result.grade.feedback}</p>}
                  <div className="assessment-rubric-results">{result.grade.rubricScores.map((score) => <div key={score.criterionId}><strong>{score.criterionName}</strong><span>{score.awardedPoints} / {score.maxPoints}</span>{score.assessorComment && <p>{score.assessorComment}</p>}</div>)}</div>
                </>
              ) : <p>Your work is saved. An assigned assessor has not graded it yet.</p>}
            </>
          )}
          <Link className="primary-link" href={"/learn/" + page.attempt.enrollmentId}>Return to course room ↗</Link>
        </section>
      ) : (
        <form className="assessment-attempt-form" onSubmit={submit}>
          {page.attempt.kind === 'quiz' ? page.questions.map((question, index) => (
            <fieldset className="assessment-question-card" key={question.id}>
              <legend><span>QUESTION {String(index + 1).padStart(2, '0')}</span>{question.prompt}</legend>
              <p>{question.points} points · {question.questionType.replaceAll('_', ' ')}</p>
              {question.options.map((option) => (
                <label className="assessment-answer-option" key={option.id}>
                  <input
                    type={question.questionType === 'single_choice' ? 'radio' : 'checkbox'}
                    name={question.id}
                    checked={(answers[question.id] ?? []).includes(option.id)}
                    onChange={() => toggleAnswer(question.id, option.id, question.questionType === 'multiple_choice')}
                  />
                  <span><strong>{option.label}</strong>{option.optionText}</span>
                </label>
              ))}
            </fieldset>
          )) : (
            <section className="assessment-question-card">
              <p className="eyebrow">Assignment response</p>
              <label className="field"><span>Your written work</span><textarea value={bodyText} onChange={(event) => setBodyText(event.target.value)} minLength={1} maxLength={100000} rows={12} required placeholder="Write your assignment response here…"/></label>
              <div className="assessment-rubric-preview"><strong>How your work will be assessed</strong>{page.rubric.map((criterion) => <p key={criterion.id}><span>{criterion.name}</span><strong>{criterion.maxPoints} points</strong></p>)}</div>
            </section>
          )}
          <button className="auth-submit assessment-submit-button" type="submit" disabled={busy}>{busy ? 'Submitting…' : page.attempt.kind === 'quiz' ? 'Submit quiz for automatic grading ↗' : 'Submit assignment ↗'}</button>
        </form>
      )}
    </main>
  );
}
