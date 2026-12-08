'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';
import { courseRequest, type CourseStudio } from '@/lib/course-api';
import { assessmentRequest, type AssessmentSummary } from '@/lib/assessment-api';

type AssessmentKind = 'quiz' | 'assignment';
type ChoiceOption = { text: string; isCorrect: boolean };
type DraftQuestion = {
  questionType: 'single_choice' | 'multiple_choice';
  prompt: string;
  points: string;
  options: ChoiceOption[];
};
type DraftCriterion = { name: string; description: string; maxPoints: string };
type DraftDefinition = {
  attemptLimit: string;
  passMark: string;
  timeLimitMinutes: string;
  requiredForCompletion: boolean;
  questions: DraftQuestion[];
  rubricCriteria: DraftCriterion[];
};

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
  const [draftEditor, setDraftEditor] = useState<{ assessmentId: string; versionId: string; versionNumber: number; title: string; kind: AssessmentKind } | null>(null);
  const [draftForm, setDraftForm] = useState<DraftDefinition | null>(null);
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
    authRequest<{ user: AuthUser }>('me')
      .then(async (session) => {
        if (!active) return;
        if (!session.user.roles.some((role) => ['instructor', 'course_author', 'administrator'].includes(role))) {
          router.replace('/workspace');
          return;
        }
        setUser(session.user);
        try {
          const [course, assessmentList] = await Promise.all([
            courseRequest<CourseStudio>(courseId + '/studio'),
            assessmentRequest<{ assessments: AssessmentSummary[] }>('courses/' + encodeURIComponent(courseId)),
          ]);
          if (!active) return;
          setStudio(course);
          setAssessments(assessmentList.assessments);
        } catch (reason) {
          if (active) setError(reason instanceof Error ? reason.message : 'Could not load this course.');
        }
      }).catch(() => {
        if (active) router.replace('/login?next=' + encodeURIComponent('/instructor/courses/' + courseId + '/assessments'));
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

  function updateDraftQuestion(index: number, patch: Partial<DraftQuestion>) {
    setDraftForm((current) => current ? ({
      ...current,
      questions: current.questions.map((question, questionIndex) => questionIndex === index ? { ...question, ...patch } : question),
    }) : current);
  }

  function updateDraftOption(questionIndex: number, optionIndex: number, patch: Partial<ChoiceOption>) {
    setDraftForm((current) => current ? ({
      ...current,
      questions: current.questions.map((question, currentQuestionIndex) => currentQuestionIndex === questionIndex
        ? { ...question, options: question.options.map((option, currentOptionIndex) => currentOptionIndex === optionIndex ? { ...option, ...patch } : option) }
        : question),
    }) : current);
  }

  function setDraftCorrectOption(questionIndex: number, optionIndex: number) {
    setDraftForm((current) => current ? ({
      ...current,
      questions: current.questions.map((question, currentQuestionIndex) => {
        if (currentQuestionIndex !== questionIndex) return question;
        return {
          ...question,
          options: question.options.map((option, currentOptionIndex) => ({
            ...option,
            isCorrect: question.questionType === 'single_choice'
              ? currentOptionIndex === optionIndex
              : currentOptionIndex === optionIndex ? !option.isCorrect : option.isCorrect,
          })),
        };
      }),
    }) : current);
  }

  function updateDraftCriterion(index: number, patch: Partial<DraftCriterion>) {
    setDraftForm((current) => current ? ({
      ...current,
      rubricCriteria: current.rubricCriteria.map((criterion, criterionIndex) => criterionIndex === index ? { ...criterion, ...patch } : criterion),
    }) : current);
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
      setDraftForm({
        attemptLimit: String(result.version.attemptLimit),
        passMark: String(Number(result.version.passMark)),
        timeLimitMinutes: result.version.timeLimitMinutes === null ? '' : String(result.version.timeLimitMinutes),
        requiredForCompletion: result.version.requiredForCompletion,
        questions: result.questions.map((question) => ({
          questionType: question.questionType,
          prompt: question.prompt,
          points: String(Number(question.points)),
          options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        })),
        rubricCriteria: result.rubricCriteria.map((criterion) => ({
          name: criterion.name,
          description: criterion.description ?? '',
          maxPoints: String(Number(criterion.maxPoints)),
        })),
      });
      setDraftEditor({ assessmentId: item.id, versionId: draft.id, versionNumber: draft.versionNumber, title: item.title, kind: item.kind });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open this assessment draft.');
    } finally {
      setDraftBusy(false);
    }
  }

  function validateDraft(): string | null {
    if (!draftEditor || !draftForm) return 'Open an assessment draft before saving.';
    const attemptLimitValue = Number(draftForm.attemptLimit);
    const passMarkValue = Number(draftForm.passMark);
    const timeLimitValue = draftForm.timeLimitMinutes === '' ? null : Number(draftForm.timeLimitMinutes);
    if (!Number.isInteger(attemptLimitValue) || attemptLimitValue < 1 || attemptLimitValue > 20) return 'Allowed attempts must be between 1 and 20.';
    if (!Number.isFinite(passMarkValue) || passMarkValue < 0 || passMarkValue > 100) return 'Pass mark must be between 0 and 100.';
    if (timeLimitValue !== null && (!Number.isInteger(timeLimitValue) || timeLimitValue < 1 || timeLimitValue > 600)) return 'Time limit must be between 1 and 600 minutes.';
    if (draftEditor.kind === 'quiz') {
      if (draftForm.questions.length < 1 || draftForm.questions.length > 100 || draftForm.rubricCriteria.length > 0) return 'A quiz needs 1–100 questions and no rubric criteria.';
      for (let index = 0; index < draftForm.questions.length; index += 1) {
        const question = draftForm.questions[index];
        if (!question.prompt.trim()) return 'Enter a prompt for question ' + (index + 1) + '.';
        if (!Number.isFinite(Number(question.points)) || Number(question.points) <= 0) return 'Question ' + (index + 1) + ' needs positive points.';
        if (question.options.length < 2 || question.options.length > 12 || question.options.some((option) => !option.text.trim())) return 'Question ' + (index + 1) + ' needs 2–12 non-empty options.';
        const correctCount = question.options.filter((option) => option.isCorrect).length;
        if ((question.questionType === 'single_choice' && correctCount !== 1) || (question.questionType === 'multiple_choice' && correctCount < 1)) {
          return question.questionType === 'single_choice'
            ? 'Choose exactly one correct option for question ' + (index + 1) + '.'
            : 'Choose at least one correct option for question ' + (index + 1) + '.';
        }
      }
    } else {
      if (draftForm.questions.length > 0 || draftForm.rubricCriteria.length < 1 || draftForm.rubricCriteria.length > 30) return 'An assignment needs 1–30 rubric criteria and no quiz questions.';
      for (let index = 0; index < draftForm.rubricCriteria.length; index += 1) {
        const criterion = draftForm.rubricCriteria[index];
        if (!criterion.name.trim() || !Number.isFinite(Number(criterion.maxPoints)) || Number(criterion.maxPoints) <= 0) return 'Rubric criterion ' + (index + 1) + ' needs a name and positive maximum points.';
      }
    }
    return null;
  }

  async function saveDraft(publish: boolean) {
    if (!draftEditor || !draftForm) return;
    const validationError = validateDraft();
    if (validationError) {
      setError(validationError);
      return;
    }
    setDraftBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        attemptLimit: Number(draftForm.attemptLimit),
        passMark: Number(draftForm.passMark),
        timeLimitMinutes: draftForm.timeLimitMinutes === '' ? null : Number(draftForm.timeLimitMinutes),
        requiredForCompletion: draftForm.requiredForCompletion,
        questions: draftForm.questions.map((question) => ({
          questionType: question.questionType,
          prompt: question.prompt,
          points: Number(question.points),
          options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        })),
        rubricCriteria: draftForm.rubricCriteria.map((criterion) => ({
          name: criterion.name,
          description: criterion.description,
          maxPoints: Number(criterion.maxPoints),
        })),
      };
      const base = 'courses/' + encodeURIComponent(courseId) + '/' + encodeURIComponent(draftEditor.assessmentId) + '/versions/' + encodeURIComponent(draftEditor.versionId);
      await assessmentRequest(base, { method: 'PUT', body: JSON.stringify(payload) });
      if (publish) {
        await assessmentRequest(base + '/publish', { method: 'POST', body: '{}' });
        setNotice('Assessment version ' + draftEditor.versionNumber + ' was published. New attempts now use this version; existing attempts remain pinned to their original version.');
        setDraftEditor(null);
        setDraftForm(null);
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
          {draftEditor && draftForm && (
            <section className="assessment-builder-block assessment-draft-editor">
              <div className="assessment-draft-heading">
                <div>
                  <p className="eyebrow">Unpublished draft · Version {draftEditor.versionNumber}</p>
                  <h3>{draftEditor.title}</h3>
                  <p>Changes remain private until you publish this version. The current published version stays available to learners.</p>
                </div>
                <span className="studio-status">Draft only</span>
              </div>

              <div className="assessment-draft-settings">
                <label className="field"><span>Allowed attempts</span>
                  <input type="number" min="1" max="20" value={draftForm.attemptLimit} onChange={(event) => setDraftForm((current) => current ? { ...current, attemptLimit: event.target.value } : current)} />
                </label>
                <label className="field"><span>Pass mark (%)</span>
                  <input type="number" min="0" max="100" value={draftForm.passMark} onChange={(event) => setDraftForm((current) => current ? { ...current, passMark: event.target.value } : current)} />
                </label>
                <label className="field"><span>Time limit (minutes)</span>
                  <input type="number" min="1" max="600" value={draftForm.timeLimitMinutes} placeholder="No time limit" onChange={(event) => setDraftForm((current) => current ? { ...current, timeLimitMinutes: event.target.value } : current)} />
                </label>
                <label className="assessment-required-toggle"><input type="checkbox" checked={draftForm.requiredForCompletion} onChange={(event) => setDraftForm((current) => current ? { ...current, requiredForCompletion: event.target.checked } : current)} /> Required for course completion</label>
              </div>

              {draftEditor.kind === 'quiz' ? (
                <div className="assessment-draft-content">
                  <div className="assessment-draft-section-heading">
                    <div><p className="eyebrow">Quiz questions</p><h4>{draftForm.questions.length} question{draftForm.questions.length === 1 ? '' : 's'}</h4></div>
                    <button className="quiet-button" type="button" disabled={draftBusy || draftForm.questions.length >= 100} onClick={() => setDraftForm((current) => current ? ({
                      ...current,
                      questions: [...current.questions, {
                        questionType: 'single_choice',
                        prompt: '',
                        points: '1',
                        options: [{ text: '', isCorrect: true }, { text: '', isCorrect: false }],
                      }],
                    }) : current)}>+ Add question</button>
                  </div>
                  {draftForm.questions.map((question, questionIndex) => (
                    <article className="assessment-draft-question" key={questionIndex}>
                      <div className="assessment-draft-question-title">
                        <strong>Question {questionIndex + 1}</strong>
                        <button className="assessment-draft-remove" type="button" disabled={draftBusy || draftForm.questions.length <= 1} onClick={() => setDraftForm((current) => current ? { ...current, questions: current.questions.filter((_, index) => index !== questionIndex) } : current)}>Remove question</button>
                      </div>
                      <label className="field"><span>Question prompt</span>
                        <textarea rows={3} maxLength={10000} value={question.prompt} onChange={(event) => updateDraftQuestion(questionIndex, { prompt: event.target.value })} placeholder="Write the question learners will answer." />
                      </label>
                      <div className="assessment-draft-question-settings">
                        <label className="field"><span>Question type</span>
                          <select value={question.questionType} onChange={(event) => updateDraftQuestion(questionIndex, { questionType: event.target.value as DraftQuestion['questionType'] })}>
                            <option value="single_choice">Single correct answer</option>
                            <option value="multiple_choice">Multiple correct answers</option>
                          </select>
                        </label>
                        <label className="field"><span>Points</span>
                          <input type="number" min="0.01" step="0.01" value={question.points} onChange={(event) => updateDraftQuestion(questionIndex, { points: event.target.value })} />
                        </label>
                      </div>
                      <div className="assessment-draft-options">
                        <div className="assessment-draft-section-heading">
                          <div><strong>Answer options</strong><small>{question.questionType === 'single_choice' ? 'Select one correct answer.' : 'Select every correct answer.'}</small></div>
                          <button className="quiet-button" type="button" disabled={draftBusy || question.options.length >= 12} onClick={() => setDraftForm((current) => current ? ({
                            ...current,
                            questions: current.questions.map((item, index) => index === questionIndex && item.options.length < 12
                              ? { ...item, options: [...item.options, { text: '', isCorrect: false }] }
                              : item),
                          }) : current)}>+ Add option</button>
                        </div>
                        {question.options.map((option, optionIndex) => (
                          <div className="assessment-draft-option" key={optionIndex}>
                            <span className="assessment-draft-option-label">{String.fromCharCode(65 + optionIndex)}</span>
                            <label className="field"><span className="sr-only">Option {optionIndex + 1}</span>
                              <input value={option.text} maxLength={2000} onChange={(event) => updateDraftOption(questionIndex, optionIndex, { text: event.target.value })} placeholder={'Answer option ' + (optionIndex + 1)} />
                            </label>
                            <label className="assessment-correct-choice">
                              <input
                                type={question.questionType === 'single_choice' ? 'radio' : 'checkbox'}
                                name={'draft-correct-' + questionIndex}
                                checked={option.isCorrect}
                                onChange={() => setDraftCorrectOption(questionIndex, optionIndex)}
                              />
                              Correct
                            </label>
                            <button className="assessment-draft-remove-icon" type="button" aria-label={'Remove option ' + (optionIndex + 1)} title="Remove option" disabled={draftBusy || question.options.length <= 2} onClick={() => setDraftForm((current) => current ? ({
                              ...current,
                              questions: current.questions.map((item, index) => index === questionIndex
                                ? { ...item, options: item.options.filter((_, currentOptionIndex) => currentOptionIndex !== optionIndex) }
                                : item),
                            }) : current)}>×</button>
                          </div>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="assessment-draft-content">
                  <div className="assessment-draft-section-heading">
                    <div><p className="eyebrow">Assignment grading</p><h4>{draftForm.rubricCriteria.length} rubric criterion{draftForm.rubricCriteria.length === 1 ? '' : 'a'}</h4></div>
                    <button className="quiet-button" type="button" disabled={draftBusy || draftForm.rubricCriteria.length >= 30} onClick={() => setDraftForm((current) => current ? ({
                      ...current,
                      rubricCriteria: [...current.rubricCriteria, { name: '', description: '', maxPoints: '5' }],
                    }) : current)}>+ Add criterion</button>
                  </div>
                  {draftForm.rubricCriteria.map((criterion, criterionIndex) => (
                    <article className="assessment-draft-criterion" key={criterionIndex}>
                      <div className="assessment-draft-question-title">
                        <strong>Criterion {criterionIndex + 1}</strong>
                        <button className="assessment-draft-remove" type="button" disabled={draftBusy || draftForm.rubricCriteria.length <= 1} onClick={() => setDraftForm((current) => current ? { ...current, rubricCriteria: current.rubricCriteria.filter((_, index) => index !== criterionIndex) } : current)}>Remove criterion</button>
                      </div>
                      <div className="assessment-draft-criterion-fields">
                        <label className="field"><span>Criterion name</span>
                          <input value={criterion.name} maxLength={180} onChange={(event) => updateDraftCriterion(criterionIndex, { name: event.target.value })} placeholder="e.g. Technical accuracy" />
                        </label>
                        <label className="field"><span>Maximum points</span>
                          <input type="number" min="0.01" step="0.01" value={criterion.maxPoints} onChange={(event) => updateDraftCriterion(criterionIndex, { maxPoints: event.target.value })} />
                        </label>
                      </div>
                      <label className="field"><span>Description / grading guidance</span>
                        <textarea rows={2} maxLength={4000} value={criterion.description} onChange={(event) => updateDraftCriterion(criterionIndex, { description: event.target.value })} placeholder="Describe what a strong submission should demonstrate." />
                      </label>
                    </article>
                  ))}
                </div>
              )}

              <div className="assessment-draft-actions">
                <button className="quiet-button" type="button" disabled={draftBusy} onClick={() => saveDraft(false)}>{draftBusy ? 'Saving…' : 'Save draft'}</button>
                <button className="auth-submit" type="button" disabled={draftBusy} onClick={() => saveDraft(true)}>{draftBusy ? 'Publishing…' : 'Save and publish version ↗'}</button>
                <button className="quiet-button" type="button" disabled={draftBusy} onClick={() => { setDraftEditor(null); setDraftForm(null); }}>Close editor</button>
              </div>
            </section>
          )}
        </section>

        <aside className="studio-sidebar assessment-existing-panel">
          <div className="studio-section-title"><div><p className="eyebrow">Course assessments</p><h2>Course assessments</h2></div><span>{assessments.length}</span></div>
          {assessments.length === 0 ? <p className="studio-empty-small">No assessments yet. Create a quiz or assignment for this course version.</p> : (
            <div className="assessment-list">
              {assessments.map((item) => (
                <article className="assessment-list-item" key={item.assessmentVersionId}>
                  <div className="learning-card-top"><span>{item.kind.toUpperCase()}</span><span>V{item.versionNumber}</span></div>
                  <h3>{item.title}</h3>
                  <p>{item.attemptLimit} attempts · pass mark {item.passMark}% · {item.timeLimitMinutes ? item.timeLimitMinutes + ' min' : 'no time limit'}</p>
                  {item.requiredForCompletion && <span className="assessment-required-label">Required for course completion</span>}
                  {item.isPublished === false
                    ? <span className="studio-status">Draft · not visible to learners until the course is published</span>
                    : <span className="studio-status published">Published</span>}
                  {item.draftVersion ? (
                    <div className="assessment-draft-actions">
                      {item.isPublished !== false && <span className="studio-status">Draft V{item.draftVersion.versionNumber} · not visible to learners</span>}
                      <button className="quiet-button" type="button" onClick={() => openDraft(item)} disabled={draftBusy}>{draftBusy ? 'Opening draft…' : 'Edit draft'}</button>
                    </div>
                  ) : item.isPublished === false ? null : (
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
