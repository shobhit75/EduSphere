'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';
import { courseRequest, type CourseStudio } from '@/lib/course-api';
import { assessmentRequest, type AssessmentSummary } from '@/lib/assessment-api';

type AssessmentKind = 'quiz' | 'assignment';
type ChoiceOption = { text: string; isCorrect: boolean };

export default function CourseAssessmentsPage() {
  const params = useParams<{ courseId: string }>();
  const courseId = params.courseId;
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [studio, setStudio] = useState<CourseStudio | null>(null);
  const [assessments, setAssessments] = useState<AssessmentSummary[]>([]);
  const [kind, setKind] = useState<AssessmentKind>('quiz');
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [attemptLimit, setAttemptLimit] = useState('2');
  const [passMark, setPassMark] = useState('60');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState('');
  const [requiredForCompletion, setRequiredForCompletion] = useState(false);
  const [versioningId, setVersioningId] = useState<string | null>(null);
  const [draftEditor, setDraftEditor] = useState<{ assessmentId: string; versionId: string; versionNumber: number; title: string } | null>(null);
  const [draftPayload, setDraftPayload] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [questionPrompt, setQuestionPrompt] = useState('');
  const [options, setOptions] = useState<ChoiceOption[]>([
    { text: '', isCorrect: true },
    { text: '', isCorrect: false },
    { text: '', isCorrect: false },
  ]);
  const [rubricNames, setRubricNames] = useState(['Conceptual accuracy', 'Explanation and examples']);
  const [rubricPoints, setRubricPoints] = useState(['5', '5']);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadAssessments() {
    const result = await assessmentRequest<{ assessments: AssessmentSummary[] }>('courses/' + encodeURIComponent(courseId));
    setAssessments(result.assessments);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      authRequest<{ user: AuthUser }>('me'),
      courseRequest<CourseStudio>(courseId + '/studio'),
      assessmentRequest<{ assessments: AssessmentSummary[] }>('courses/' + encodeURIComponent(courseId)),
    ]).then(([session, course, assessmentList]) => {
      if (!active) return;
      if (!session.user.roles.some((role) => ['instructor', 'course_author', 'administrator'].includes(role))) {
        router.replace('/workspace');
        return;
      }
      setUser(session.user);
      setStudio(course);
      setAssessments(assessmentList.assessments);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load this course.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [courseId, router]);

  function setCorrectOption(index: number) {
    setOptions((current) => current.map((option, optionIndex) => ({ ...option, isCorrect: optionIndex === index })));
  }

  async function createAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = kind === 'quiz'
        ? {
          kind,
          title,
          instructions,
          attemptLimit: Number(attemptLimit),
          passMark: Number(passMark),
          timeLimitMinutes: timeLimitMinutes === '' ? null : Number(timeLimitMinutes),
          requiredForCompletion,
          questions: [{
            questionType: 'single_choice',
            prompt: questionPrompt,
            points: 1,
            options,
          }],
        }
        : {
          kind,
          title,
          instructions,
          attemptLimit: Number(attemptLimit),
          passMark: Number(passMark),
          timeLimitMinutes: timeLimitMinutes === '' ? null : Number(timeLimitMinutes),
          requiredForCompletion,
          rubricCriteria: rubricNames.map((name, index) => ({
            name,
            maxPoints: Number(rubricPoints[index]),
            description: '',
          })),
        };

      await assessmentRequest('courses/' + encodeURIComponent(courseId), {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setTitle('');
      setInstructions('');
      setQuestionPrompt('');
      setOptions([
        { text: '', isCorrect: true },
        { text: '', isCorrect: false },
        { text: '', isCorrect: false },
      ]);
      await loadAssessments();
      setNotice('Assessment version 1 was published and is now available to learners enrolled in this course version.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create this assessment.');
    } finally {
      setBusy(false);
    }
  }

  async function openDraft(item: AssessmentSummary) {
    const draft = item.draftVersion;
    if (!draft) return;
    setDraftBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await assessmentRequest<{
        assessment: { id: string; title: string; kind: AssessmentKind };
        version: { id: string; versionNumber: number; attemptLimit: number; passMark: string; timeLimitMinutes: number | null; requiredForCompletion: boolean };
        questions: Array<{ questionType: 'single_choice' | 'multiple_choice'; prompt: string; points: string; options: Array<{ text: string; isCorrect: boolean }> }>;
        rubricCriteria: Array<{ name: string; description: string | null; maxPoints: string }>;
      }>('courses/' + encodeURIComponent(courseId) + '/' + encodeURIComponent(item.id) + '/versions/' + encodeURIComponent(draft.id));
      setDraftPayload(JSON.stringify({
        attemptLimit: result.version.attemptLimit,
        passMark: Number(result.version.passMark),
        timeLimitMinutes: result.version.timeLimitMinutes,
        requiredForCompletion: result.version.requiredForCompletion,
        questions: result.questions.map((question) => ({
          questionType: question.questionType,
          prompt: question.prompt,
          points: Number(question.points),
          options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        })),
        rubricCriteria: result.rubricCriteria.map((criterion) => ({
          name: criterion.name,
          description: criterion.description ?? '',
          maxPoints: Number(criterion.maxPoints),
        })),
      }, null, 2));
      setDraftEditor({ assessmentId: item.id, versionId: draft.id, versionNumber: draft.versionNumber, title: item.title });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open this assessment draft.');
    } finally {
      setDraftBusy(false);
    }
  }

  async function saveDraft(publish: boolean) {
    if (!draftEditor) return;
    setDraftBusy(true);
    setError('');
    setNotice('');
    try {
      let payload: unknown;
      try {
        payload = JSON.parse(draftPayload);
      } catch {
        throw new Error('The draft JSON is invalid. Fix the syntax before saving.');
      }
      const base = 'courses/' + encodeURIComponent(courseId) + '/' + encodeURIComponent(draftEditor.assessmentId) + '/versions/' + encodeURIComponent(draftEditor.versionId);
      await assessmentRequest(base, { method: 'PUT', body: JSON.stringify(payload) });
      if (publish) {
        await assessmentRequest(base + '/publish', { method: 'POST', body: '{}' });
        setNotice('Assessment version ' + draftEditor.versionNumber + ' was published. New attempts now use this version; existing attempts remain pinned to their original version.');
        setDraftEditor(null);
      } else {
        setNotice('Draft version ' + draftEditor.versionNumber + ' was saved. Learners still see the previous published version.');
      }
      await loadAssessments();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this assessment draft.');
    } finally {
      setDraftBusy(false);
    }
  }

  async function createNextVersion(item: AssessmentSummary) {
    setVersioningId(item.id);
    setError('');
    setNotice('');
    try {
      const result = await assessmentRequest<{ version: { versionNumber: number } }>(
        'courses/' + encodeURIComponent(courseId) + '/' + encodeURIComponent(item.id) + '/versions',
        { method: 'POST', body: '{}' },
      );
      await loadAssessments();
      setNotice('Draft version ' + result.version.versionNumber + ' was created from the latest published copy. Edit and publish it when it is ready; learners continue using the published version until then.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create the next assessment version.');
    } finally {
      setVersioningId(null);
    }
  }

  if (loading) return <main className="studio-loading">Checking course author access…</main>;

  return (
    <main className="studio-shell assessment-admin-shell">
      <header className="workspace-header">
        <Link className="brand" href="/instructor/courses"><span className="brand-mark">E</span><span>EduSphere</span></Link>
        <div className="studio-header-actions"><Link className="quiet-link" href="/catalog">Learner catalog</Link><span className="studio-user">{user?.displayName}</span></div>
      </header>
      <section className="studio-heading">
        <p className="eyebrow">Assessment authoring · {studio?.version.status} course</p>
        <h1>{studio?.version.title ?? 'Course assessments'}</h1>
        <p>Create assessments, revise them in an editable draft, and publish a new immutable version when the content is ready.</p>
        <Link className="back-home" href="/instructor/courses">← Back to course studio</Link>
      </section>
      {error && <p className="studio-message studio-error" role="alert">{error}</p>}
      {notice && <p className="studio-message studio-success" role="status">{notice}</p>}

      <div className="assessment-admin-grid">
        <section className="studio-editor assessment-create-panel">
          <div className="studio-section-title"><div><p className="eyebrow">New assessment</p><h2>Design the learner task</h2></div></div>
          <form className="studio-form assessment-form" onSubmit={createAssessment}>
            <label className="field"><span>Assessment type</span>
              <select value={kind} onChange={(event) => setKind(event.target.value as AssessmentKind)}>
                <option value="quiz">Auto-graded quiz</option>
                <option value="assignment">Written assignment</option>
              </select>
            </label>
            <label className="field"><span>Title</span><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={220} required placeholder="Foundations knowledge check"/></label>
            <label className="field"><span>Instructions</span><textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={3} maxLength={20000} placeholder="Tell learners what to do."/></label>
            <div className="assessment-form-row">
              <label className="field"><span>Allowed attempts</span><input type="number" min="1" max="20" value={attemptLimit} onChange={(event) => setAttemptLimit(event.target.value)} required/></label>
              <label className="field"><span>Pass mark (%)</span><input type="number" min="0" max="100" value={passMark} onChange={(event) => setPassMark(event.target.value)} required/></label>
            </div>
            <div className="assessment-form-row">
              <label className="field"><span>Time limit (minutes, optional)</span><input type="number" min="1" max="600" value={timeLimitMinutes} onChange={(event) => setTimeLimitMinutes(event.target.value)} placeholder="No time limit"/></label>
              <label className="assessment-required-toggle"><input type="checkbox" checked={requiredForCompletion} onChange={(event) => setRequiredForCompletion(event.target.checked)}/> Required to complete the course</label>
            </div>
            {kind === 'quiz' ? (
              <section className="assessment-builder-block">
                <p className="eyebrow">Single-choice question</p>
                <label className="field"><span>Question prompt</span><textarea value={questionPrompt} onChange={(event) => setQuestionPrompt(event.target.value)} rows={3} required placeholder="Which statement best describes a database index?"/></label>
                {options.map((option, index) => (
                  <div className="assessment-option-builder" key={index}>
                    <label className="field"><span>Option {String.fromCharCode(65 + index)}</span><input value={option.text} onChange={(event) => setOptions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, text: event.target.value } : item))} required placeholder="Enter an answer choice"/></label>
                    <label className="assessment-correct-choice"><input type="radio" name="correct-option" checked={option.isCorrect} onChange={() => setCorrectOption(index)}/> Correct</label>
                  </div>
                ))}
              </section>
            ) : (
              <section className="assessment-builder-block">
                <p className="eyebrow">Grading rubric</p>
                {rubricNames.map((name, index) => (
                  <div className="assessment-rubric-builder" key={index}>
                    <label className="field"><span>Criterion {index + 1}</span><input value={name} onChange={(event) => setRubricNames((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} required/></label>
                    <label className="field"><span>Maximum points</span><input type="number" min="0.01" step="0.01" value={rubricPoints[index]} onChange={(event) => setRubricPoints((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} required/></label>
                  </div>
                ))}
              </section>
            )}
            <button className="auth-submit" type="submit" disabled={busy || studio?.version.status !== 'published'}>{busy ? 'Publishing…' : 'Publish assessment version 1 ↗'}</button>
            {studio?.version.status !== 'published' && <p className="studio-empty-small">Publish the course before adding an assessment.</p>}
          </form>
          {draftEditor && (
            <section className="assessment-builder-block assessment-draft-editor">
              <p className="eyebrow">Unpublished draft · Version {draftEditor.versionNumber}</p>
              <h3>{draftEditor.title}</h3>
              <p>Edit the copied questions/options or rubric and assessment rules as JSON. Saving does not expose this draft to learners.</p>
              <label className="field"><span>Editable assessment definition</span>
                <textarea value={draftPayload} onChange={(event) => setDraftPayload(event.target.value)} rows={22} spellCheck={false} className="assessment-draft-json" />
              </label>
              <div className="assessment-form-row">
                <button className="quiet-button" type="button" disabled={draftBusy} onClick={() => saveDraft(false)}>{draftBusy ? 'Saving…' : 'Save draft'}</button>
                <button className="auth-submit" type="button" disabled={draftBusy} onClick={() => saveDraft(true)}>{draftBusy ? 'Publishing…' : 'Save and publish version ↗'}</button>
                <button className="quiet-button" type="button" disabled={draftBusy} onClick={() => setDraftEditor(null)}>Close editor</button>
              </div>
            </section>
          )}
        </section>

        <aside className="studio-sidebar assessment-existing-panel">
          <div className="studio-section-title"><div><p className="eyebrow">Course assessments</p><h2>Published versions</h2></div><span>{assessments.length}</span></div>
          {assessments.length === 0 ? <p className="studio-empty-small">No assessments yet. Create a quiz or assignment for the published course version.</p> : (
            <div className="assessment-list">
              {assessments.map((item) => (
                <article className="assessment-list-item" key={item.assessmentVersionId}>
                  <div className="learning-card-top"><span>{item.kind.toUpperCase()}</span><span>V{item.versionNumber}</span></div>
                  <h3>{item.title}</h3>
                  <p>{item.attemptLimit} attempts · pass mark {item.passMark}% · {item.timeLimitMinutes ? item.timeLimitMinutes + ' min' : 'no time limit'}</p>
                  {item.requiredForCompletion && <span className="assessment-required-label">Required for course completion</span>}
                  <span className="studio-status published">Published</span>
                  {item.draftVersion ? (
                    <div className="assessment-draft-actions">
                      <span className="studio-status">Draft V{item.draftVersion.versionNumber} · not visible to learners</span>
                      <button className="quiet-button" type="button" onClick={() => openDraft(item)} disabled={draftBusy}>{draftBusy ? 'Opening draft…' : 'Edit draft'}</button>
                    </div>
                  ) : (
                    <button className="quiet-button" type="button" onClick={() => createNextVersion(item)} disabled={versioningId !== null}>{versioningId === item.id ? 'Creating draft…' : 'Create next version draft'}</button>
                  )}
                </article>
              ))}
            </div>
          )}
          <div className="assessment-admin-note"><strong>Versioning rule</strong><p>A copied revision starts unpublished. Instructors can edit its questions, options, rubric and rules; learners continue using the latest published version until the draft is published. Published versions are immutable and existing attempts stay pinned to their original version.</p></div>
          <Link className="quiet-link" href="/assessor">Open assessor workspace ↗</Link>
        </aside>
      </div>
    </main>
  );
}
