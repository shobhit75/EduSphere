const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';

export interface CourseSummary { id: string; slug: string; visibility: 'private' | 'public' | 'unlisted'; updatedAt: string; ownerId: string; }
export interface CourseLesson { id: string; topicId: string; title: string; summary: string | null; contentType: 'text' | 'video' | 'file' | 'external'; body: string | null; contentUrl: string | null; estimatedMinutes: number | null; position: number; isPreview: boolean; }
export interface CourseTopic { id: string; title: string; description: string | null; position: number; lessons: CourseLesson[]; }
export interface CourseStudio { course: { id: string; slug: string; visibility: 'private' | 'public' | 'unlisted'; ownerId: string }; version: { id: string; title: string; description: string | null; status: 'draft' | 'published' | 'archived'; versionNumber: number }; topics: CourseTopic[]; }
export interface CourseCatalogItem { id: string; slug: string; title: string; description: string | null; versionNumber: number; publishedAt: string | null; instructorName: string; }
export interface PublicCourseLesson { id: string; topicId: string; title: string; summary: string | null; contentType: 'text' | 'video' | 'file' | 'external'; estimatedMinutes: number | null; position: number; isPreview: boolean; }
export interface PublicCourseTopic { id: string; title: string; description: string | null; position: number; lessons: PublicCourseLesson[]; }
export interface PublicCourseDetail { course: CourseCatalogItem; topics: PublicCourseTopic[]; }

export async function courseRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(API_BASE + '/api/v1/courses' + (path ? '/' + path.replace(/^\/+/, '') : ''), {
    ...options, credentials: 'include', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const payload = await response.json().catch(() => null) as { data?: T; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message ?? 'The course request could not be completed.');
  if (!payload || !('data' in payload)) throw new Error('The server returned an unexpected course response.');
  return payload.data as T;
}
