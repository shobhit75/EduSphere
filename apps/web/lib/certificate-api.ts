const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';

export interface EnrollmentCompletion {
  enrollment: {
    id: string;
    userId: string;
    courseId: string;
    courseVersionId: string;
    status: 'active' | 'completed' | 'cancelled' | 'expired';
    completedAt: string | null;
  };
  eligible: boolean;
  lessons: { total: number; completed: number; remainingLessonIds: string[] };
  assessments: { required: number; passed: number; remainingAssessmentVersionIds: string[] };
  certificate: {
    id: string;
    certificateNumber: string;
    issuedAt: string;
    revokedAt: string | null;
  } | null;
}

export async function certificateRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(API_BASE + '/api/v1/certificates/' + path.replace(/^\/+/, ''), {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const payload = await response.json().catch(() => null) as { data?: T; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message ?? 'The certificate request could not be completed.');
  if (!payload || !('data' in payload)) throw new Error('The server returned an unexpected certificate response.');
  return payload.data as T;
}
