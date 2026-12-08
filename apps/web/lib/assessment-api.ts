const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';

export interface AssessmentSummary {
  id: string;
  assessmentId?: string;
  assessmentVersionId: string;
  kind: 'quiz' | 'assignment';
  title: string;
  instructions: string | null;
  versionNumber: number;
  attemptLimit: number;
  passMark: string;
  timeLimitMinutes: number | null;
  requiredForCompletion: boolean;
  isPublished?: boolean;
  draftVersion?: {
    id: string;
    versionNumber: number;
    attemptLimit: number;
    passMark: string;
    timeLimitMinutes: number | null;
    requiredForCompletion: boolean;
  } | null;
  attemptsUsed?: number;
  canStartAttempt?: boolean;
  latestAttempt?: {
    id: string;
    attemptNumber: number;
    versionNumber: number;
    status: 'in_progress' | 'submitted' | 'graded' | 'voided';
    score: string | null;
    passed: boolean | null;
  } | null;
}

export interface AssessmentQuestion {
  id: string;
  questionType: 'single_choice' | 'multiple_choice';
  prompt: string;
  points: string;
  position: number;
  options: Array<{ id: string; label: string; optionText: string; position: number }>;
}

export interface AssessmentRubricCriterion {
  id: string;
  name: string;
  description: string | null;
  maxPoints: string;
  position: number;
}

export interface AssessmentAttemptPage {
  attempt: {
    id: string;
    enrollmentId: string;
    assessmentVersionId: string;
    attemptNumber: number;
    status: 'in_progress' | 'submitted' | 'graded' | 'voided';
    score: string | null;
    maxScore: string | null;
    passed: boolean | null;
    title: string;
    instructions: string | null;
    kind: 'quiz' | 'assignment';
    passMark: string;
    timeLimitMinutes: number | null;
    expiresAt: string | null;
  };
  questions: AssessmentQuestion[];
  rubric: AssessmentRubricCriterion[];
}

export async function assessmentRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(API_BASE + '/api/v1/assessments/' + path.replace(/^\/+/, ''), {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const payload = await response.json().catch(() => null) as { data?: T; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message ?? 'The assessment request could not be completed.');
  if (!payload || !('data' in payload)) throw new Error('The server returned an unexpected assessment response.');
  return payload.data as T;
}
