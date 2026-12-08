const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';

export type LearningProgressStatus = 'not_started' | 'in_progress' | 'completed';
export type EnrollmentStatus = 'active' | 'completed';

export interface LearningEnrollment {
  id: string;
  courseId: string;
  courseVersionId: string;
  status: EnrollmentStatus;
  enrolledAt: string;
  completedAt: string | null;
  course: { slug: string; title: string; description: string | null; versionNumber: number };
  progress: { totalLessons: number; completedLessons: number; percentage: number };
}

export interface LearningLessonSummary {
  id: string;
  title: string;
  summary: string | null;
  contentType: 'text' | 'video' | 'file' | 'external';
  estimatedMinutes: number | null;
  position: number;
  progress: {
    status: LearningProgressStatus;
    lastPositionSeconds: number;
    startedAt: string | null;
    completedAt: string | null;
  };
}

export interface LearningTopic {
  id: string;
  title: string;
  description: string | null;
  position: number;
  lessons: LearningLessonSummary[];
}

export interface LearningCourseRoom {
  enrollment: { id: string; status: EnrollmentStatus; enrolledAt: string; completedAt: string | null };
  course: { slug: string; title: string; description: string | null; versionNumber: number };
  topics: LearningTopic[];
}

export interface LearningLessonDetail {
  lesson: {
    id: string;
    title: string;
    summary: string | null;
    contentType: 'text' | 'video' | 'file' | 'external';
    body: string | null;
    contentUrl: string | null;
    estimatedMinutes: number | null;
    position: number;
    isPreview: boolean;
  };
  progress: LearningLessonSummary['progress'] & { enrollmentId?: string; lessonId?: string };
}

export async function learningRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(API_BASE + '/api/v1/learning/' + path.replace(/^\/+/, ''), {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const payload = await response.json().catch(() => null) as { data?: T; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message ?? 'The learning request could not be completed.');
  if (!payload || !('data' in payload)) throw new Error('The server returned an unexpected learning response.');
  return payload.data as T;
}
