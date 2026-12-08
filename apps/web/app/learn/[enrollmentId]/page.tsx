'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  learningRequest,
  type LearningCourseRoom,
  type LearningLessonDetail,
  type LearningProgressStatus,
} from '@/lib/learning-api';
import { assessmentRequest, type AssessmentSummary } from '@/lib/assessment-api';
import { certificateRequest, type EnrollmentCompletion } from '@/lib/certificate-api';

export default function LearningCoursePage() {
  const params = useParams<{ enrollmentId: string }>();
  const enrollmentId = params.enrollmentId;
  const router = useRouter();
  const [room, setRoom] = useState<LearningCourseRoom | null>(null);
  const [assessments, setAssessments] = useState<AssessmentSummary[]>([]);
  const [assessmentBusyId, setAssessmentBusyId] = useState<string | null>(null);
  const [assessmentError, setAssessmentError] = useState('');
  const [completion, setCompletion] = useState<EnrollmentCompletion | null>(null);
  const [certificateBusy, setCertificateBusy] = useState(false);
  const [certificateError, setCertificateError] = useState('');
  const [certificateNotice, setCertificateNotice] = useState('');
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [lesson, setLesson] = useState<LearningLessonDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [lessonLoading, setLessonLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    learningRequest<LearningCourseRoom>('enrollments/' + encodeURIComponent(enrollmentId) + '/lessons')
      .then((result) => {
        if (!active) return;
        setRoom(result);
        const firstLesson = result.topics.flatMap((topic) => topic.lessons)[0];
        if (firstLesson) setSelectedLessonId(firstLesson.id);
      })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Could not open this course.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enrollmentId]);

  useEffect(() => {
    let active = true;
    assessmentRequest<{ assessments: AssessmentSummary[] }>('enrollments/' + encodeURIComponent(enrollmentId))
      .then((result) => { if (active) setAssessments(result.assessments); })
      .catch((reason: unknown) => { if (active) setAssessmentError(reason instanceof Error ? reason.message : 'Could not load course assessments.'); });
    return () => { active = false; };
  }, [enrollmentId]);

  useEffect(() => {
    let active = true;
    certificateRequest<EnrollmentCompletion>('enrollments/' + encodeURIComponent(enrollmentId) + '/eligibility')
      .then((result) => { if (active) setCompletion(result); })
      .catch((reason: unknown) => { if (active) setCertificateError(reason instanceof Error ? reason.message : 'Could not load completion requirements.'); });
    return () => { active = false; };
  }, [enrollmentId]);

  useEffect(() => {
    if (!selectedLessonId) return;
    let active = true;
    setLessonLoading(true);
    setMessage('');
    learningRequest<LearningLessonDetail>(
      'enrollments/' + encodeURIComponent(enrollmentId) + '/lessons/' + encodeURIComponent(selectedLessonId),
    )
      .then((result) => { if (active) setLesson(result); })
      .catch((reason: unknown) => {
        if (active) {
          setLesson(null);
          setError(reason instanceof Error ? reason.message : 'Could not load lesson content.');
        }
      })
      .finally(() => { if (active) setLessonLoading(false); });
    return () => { active = false; };
  }, [enrollmentId, selectedLessonId]);

  const lessons = useMemo(() => room?.topics.flatMap((topic) => topic.lessons) ?? [], [room]);
  const completedCount = lessons.filter((item) => item.progress.status === 'completed').length;
  const percentage = lessons.length ? Math.round(completedCount / lessons.length * 100) : 0;

  async function startAssessment(assessmentVersionId: string) {
    setAssessmentBusyId(assessmentVersionId);
    setAssessmentError('');
    try {
      const result = await assessmentRequest<{ attempt: { id: string } }>(
        'enrollments/' + encodeURIComponent(enrollmentId) + '/' + encodeURIComponent(assessmentVersionId) + '/attempts',
        { method: 'POST', body: '{}' },
      );
      router.push('/assessments/attempt/' + result.attempt.id);
    } catch (reason) {
      setAssessmentError(reason instanceof Error ? reason.message : 'Could not start this assessment.');
    } finally {
      setAssessmentBusyId(null);
    }
  }

  async function issueCertificate() {
    setCertificateBusy(true);
    setCertificateError('');
    setCertificateNotice('');
    try {
      const result = await certificateRequest<{ certificate: EnrollmentCompletion['certificate']; alreadyIssued: boolean }>(
        'enrollments/' + encodeURIComponent(enrollmentId) + '/issue',
        { method: 'POST', body: '{}' },
      );
      const latest = await certificateRequest<EnrollmentCompletion>('enrollments/' + encodeURIComponent(enrollmentId) + '/eligibility');
      setCompletion(latest);
      setCertificateNotice(result.alreadyIssued ? 'Your certificate was already issued.' : 'Your course certificate has been issued.');
    } catch (reason) {
      setCertificateError(reason instanceof Error ? reason.message : 'Could not issue your certificate.');
    } finally {
      setCertificateBusy(false);
    }
  }

  async function saveProgress(status: LearningProgressStatus) {
    if (!lesson || !selectedLessonId) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await learningRequest<{
        progress: { status: LearningProgressStatus; lastPositionSeconds: number; startedAt: string | null; completedAt: string | null };
        enrollment: { status: 'active' | 'completed'; completedAt: string | null };
      }>(
        'enrollments/' + encodeURIComponent(enrollmentId) + '/lessons/' + encodeURIComponent(selectedLessonId) + '/progress',
        { method: 'PATCH', body: JSON.stringify({ status, lastPositionSeconds: lesson.progress.lastPositionSeconds }) },
      );
      setLesson({ ...lesson, progress: result.progress });
      setRoom((current) => current ? {
        ...current,
        enrollment: { ...current.enrollment, status: result.enrollment.status, completedAt: result.enrollment.completedAt },
        topics: current.topics.map((topic) => ({
          ...topic,
          lessons: topic.lessons.map((item) => item.id === selectedLessonId ? { ...item, progress: result.progress } : item),
        })),
      } : current);
      const latestCompletion = await certificateRequest<EnrollmentCompletion>('enrollments/' + encodeURIComponent(enrollmentId) + '/eligibility');
      setCompletion(latestCompletion);
      setMessage(result.progress.status === 'completed' ? 'Lesson completed. Your progress is saved.' : 'Your learning progress is saved.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save progress.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <main className="catalog-shell"><p className="catalog-empty">Opening your course…</p></main>;
  if (!room) return <main className="catalog-shell"><Link className="back-home" href="/workspace/learning">← My learning</Link><p className="studio-message studio-error">{error || 'This enrollment could not be found.'}</p></main>;

  return (
    <main className="catalog-shell learning-shell">
      <header className="workspace-header">
        <Link className="brand" href="/"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <div className="studio-header-actions"><Link className="quiet-link" href="/workspace/learning">My learning</Link><Link className="quiet-link" href="/workspace">My workspace</Link></div>
      </header>
      <section className="learning-room-heading">
        <p className="eyebrow">Course room · Version {room.course.versionNumber}</p>
        <h1>{room.course.title}</h1>
        <p>{room.course.description || 'Work through the lessons below. Your completion is saved to your enrollment.'}</p>
        <div className="learning-room-progress">
          <div className="learning-progress-track" role="progressbar" aria-label="Course completion" aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100}><span style={{ width: percentage + '%' }} /></div>
          <strong>{percentage}% complete</strong>
          <span>{completedCount} of {lessons.length} lessons completed</span>
        </div>
      </section>
      {completion && (
        <section className="learning-completion-panel">
          <div className="studio-section-title">
            <div><p className="eyebrow">Completion requirements</p><h2>{completion.eligible ? 'Course requirements met' : 'Keep progressing toward completion'}</h2></div>
            <span className={'studio-status ' + (completion.eligible ? 'published' : '')}>{completion.eligible ? 'Eligible' : 'In progress'}</span>
          </div>
          <div className="learning-completion-stats">
            <div><strong>{completion.lessons.completed} / {completion.lessons.total}</strong><span>Lessons completed</span></div>
            <div><strong>{completion.assessments.passed} / {completion.assessments.required}</strong><span>Required assessments passed</span></div>
          </div>
          {completion.assessments.remainingAssessmentVersionIds.length > 0 && <p className="learning-completion-hint">Pass all required assessments to unlock your certificate.</p>}
          {completion.certificate?.revokedAt ? (
            <p className="studio-message studio-error">Certificate {completion.certificate.certificateNumber} was revoked because a completion requirement is no longer satisfied. Contact your course administrator.</p>
          ) : completion.certificate ? (
            <div className="learning-certificate-issued">
              <div><p className="eyebrow">Certificate issued</p><strong>{completion.certificate.certificateNumber}</strong><span>Issued {new Date(completion.certificate.issuedAt).toLocaleDateString()}</span></div>
              <Link className="quiet-link" href={'/certificates/verify/' + encodeURIComponent(completion.certificate.certificateNumber)}>Verify certificate ↗</Link>
            </div>
          ) : completion.eligible ? (
            <button className="auth-submit learning-certificate-button" type="button" onClick={issueCertificate} disabled={certificateBusy}>{certificateBusy ? 'Issuing certificate…' : 'Issue my course certificate ↗'}</button>
          ) : (
            <p className="learning-completion-hint">{completion.lessons.remainingLessonIds.length} lesson(s) and {completion.assessments.remainingAssessmentVersionIds.length} required assessment(s) remain.</p>
          )}
          {certificateError && <p className="studio-message studio-error" role="alert">{certificateError}</p>}
          {certificateNotice && <p className="studio-message studio-success" role="status">{certificateNotice}</p>}
        </section>
      )}
      {assessmentError && <p className="studio-message studio-error" role="alert">{assessmentError}</p>}
      {assessments.length > 0 && (
        <section className="learning-assessment-section">
          <div className="studio-section-title"><div><p className="eyebrow">Knowledge and practice</p><h2>Course assessments</h2></div><span>{assessments.length}</span></div>
          <div className="learning-assessment-grid">
            {assessments.map((assessment) => (
              <article className="learning-assessment-card" key={assessment.assessmentVersionId}>
                <div className="learning-card-top"><span>{assessment.kind.toUpperCase()}</span><span>V{assessment.versionNumber}</span></div>
                <h3>{assessment.title}</h3>
                <p>{assessment.instructions || 'Complete this course assessment.'}</p>
                <div className="learning-assessment-meta"><span>{assessment.attemptsUsed ?? 0} / {assessment.attemptLimit} attempts used</span><span>Pass mark {assessment.passMark}%</span></div>
                {assessment.latestAttempt?.status === 'in_progress' ? (
                  <Link className="primary-link" href={'/assessments/attempt/' + assessment.latestAttempt.id}>Resume attempt ↗</Link>
                ) : assessment.latestAttempt?.status === 'submitted' ? (
                  <span className="studio-status">Awaiting grading</span>
                ) : assessment.latestAttempt?.status === 'graded' ? (
                  <>
                    <div className="learning-assessment-result"><strong>{assessment.latestAttempt.score ?? '0'} points</strong><span>{assessment.latestAttempt.passed ? 'Passed' : 'Not passed'} · latest attempt V{assessment.latestAttempt.versionNumber}</span></div>
                    {assessment.canStartAttempt && <button className="quiet-button learning-assessment-retry" type="button" onClick={() => startAssessment(assessment.assessmentVersionId)} disabled={assessmentBusyId !== null}>{assessmentBusyId === assessment.assessmentVersionId ? 'Starting…' : 'Start another attempt ↗'}</button>}
                  </>
                ) : assessment.canStartAttempt ? (
                  <button className="auth-submit" type="button" onClick={() => startAssessment(assessment.assessmentVersionId)} disabled={assessmentBusyId !== null}>{assessmentBusyId === assessment.assessmentVersionId ? 'Starting…' : 'Start assessment ↗'}</button>
                ) : <span className="studio-status">Attempt limit reached</span>}
              </article>
            ))}
          </div>
        </section>
      )}
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      <div className="learning-room-layout">
        <aside className="learning-outline">
          <p className="eyebrow">Course outline</p>
          {room.topics.map((topic) => (
            <section key={topic.id} className="learning-outline-topic">
              <h2>{topic.title}</h2>
              {topic.lessons.map((item) => (
                <button
                  className={'learning-outline-lesson' + (selectedLessonId === item.id ? ' is-selected' : '')}
                  key={item.id}
                  onClick={() => { setSelectedLessonId(item.id); setLesson(null); setError(''); }}
                  type="button"
                >
                  <span className="learning-lesson-state">{item.progress.status === 'completed' ? '✓' : item.progress.status === 'in_progress' ? '↗' : String(item.position).padStart(2, '0')}</span>
                  <span><strong>{item.title}</strong><small>{item.estimatedMinutes ? item.estimatedMinutes + ' min' : item.contentType}</small></span>
                </button>
              ))}
            </section>
          ))}
        </aside>
        <article className="learning-lesson-panel">
          {lessonLoading ? <p className="catalog-empty">Loading lesson content…</p> : !lesson ? (
            <div className="studio-empty-state"><h2>Select a lesson</h2><p>Choose a lesson from the course outline.</p></div>
          ) : (
            <>
              <p className="eyebrow">{lesson.lesson.contentType} lesson</p>
              <h2>{lesson.lesson.title}</h2>
              {lesson.lesson.summary && <p className="learning-lesson-summary">{lesson.lesson.summary}</p>}
              {lesson.lesson.contentType === 'text' && lesson.lesson.body ? (
                <div className="learning-lesson-body">{lesson.lesson.body}</div>
              ) : lesson.lesson.contentType === 'video' && lesson.lesson.contentUrl ? (
                <div className="learning-media-panel">
                  <video className="learning-media-video" controls playsInline preload="metadata">
                    <source src={lesson.lesson.contentUrl} />
                    Your browser does not support HTML video playback.
                  </video>
                  <a className="quiet-link" href={lesson.lesson.contentUrl} target="_blank" rel="noreferrer">Open video in a new tab ↗</a>
                </div>
              ) : lesson.lesson.contentType === 'file' && lesson.lesson.contentUrl ? (
                <div className="learning-media-panel">
                  <iframe className="learning-media-pdf" title={lesson.lesson.title + ' PDF'} src={lesson.lesson.contentUrl} loading="lazy" />
                  <a className="quiet-link" href={lesson.lesson.contentUrl} target="_blank" rel="noreferrer">Open or download PDF ↗</a>
                </div>
              ) : lesson.lesson.contentType === 'external' && lesson.lesson.contentUrl ? (
                <div className="learning-external-content">
                  <p>This lesson includes an external learning resource.</p>
                  <a className="primary-link" href={lesson.lesson.contentUrl} target="_blank" rel="noreferrer">Open lesson resource ↗</a>
                </div>
              ) : <p className="studio-message studio-error">This lesson does not have playable content yet.</p>}
              <div className="learning-lesson-footer">
                <span className="studio-status">{lesson.progress.status.replaceAll('_', ' ')}</span>
                {lesson.progress.status !== 'completed' && (
                  <div className="learning-lesson-actions">
                    <button className="quiet-button" type="button" onClick={() => saveProgress('in_progress')} disabled={saving}>{saving ? 'Saving…' : 'Save as in progress'}</button>
                    <button className="auth-submit" type="button" onClick={() => saveProgress('completed')} disabled={saving}>{saving ? 'Saving…' : 'Mark lesson complete'}</button>
                  </div>
                )}
              </div>
              {message && <p className="studio-message studio-success" role="status">{message}</p>}
            </>
          )}
        </article>
      </div>
    </main>
  );
}
