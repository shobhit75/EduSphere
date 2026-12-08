import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import {
  assessmentAttempts, assessmentVersions, certificates, enrollments, lessonProgress, lessons,
} from '@edusphere/database/schema';

export interface EnrollmentCompletionSummary {
  enrollment: {
    id: string;
    userId: string;
    courseId: string;
    courseVersionId: string;
    status: 'active' | 'completed' | 'cancelled' | 'expired';
    completedAt: Date | null;
  };
  eligible: boolean;
  lessons: {
    total: number;
    completed: number;
    remainingLessonIds: string[];
  };
  assessments: {
    required: number;
    passed: number;
    remainingAssessmentVersionIds: string[];
  };
  certificate: {
    id: string;
    certificateNumber: string;
    issuedAt: Date;
    revokedAt: Date | null;
  } | null;
}

export async function synchronizeEnrollmentCompletion(enrollmentId: string): Promise<EnrollmentCompletionSummary | null> {
  return db.transaction(async (tx) => {
    const [enrollment] = await tx.select({
      id: enrollments.id,
      userId: enrollments.userId,
      courseId: enrollments.courseId,
      courseVersionId: enrollments.courseVersionId,
      status: enrollments.status,
      completedAt: enrollments.completedAt,
    }).from(enrollments)
      .where(eq(enrollments.id, enrollmentId))
      .for('update')
      .limit(1);
    if (!enrollment) return null;

    const courseLessons = await tx.select({ id: lessons.id }).from(lessons)
      .where(eq(lessons.courseVersionId, enrollment.courseVersionId));
    const progressRows = courseLessons.length === 0 ? [] : await tx.select({
      lessonId: lessonProgress.lessonId,
      status: lessonProgress.status,
    }).from(lessonProgress)
      .where(and(
        eq(lessonProgress.enrollmentId, enrollment.id),
        inArray(lessonProgress.lessonId, courseLessons.map((lesson) => lesson.id)),
      ));
    const completedLessonIds = new Set(progressRows.filter((row) => row.status === 'completed').map((row) => row.lessonId));
    const remainingLessonIds = courseLessons.map((lesson) => lesson.id).filter((id) => !completedLessonIds.has(id));
    const lessonsComplete = courseLessons.length > 0 && remainingLessonIds.length === 0;

    const publishedVersions = await tx.select({
      id: assessmentVersions.id,
      assessmentId: assessmentVersions.assessmentId,
      versionNumber: assessmentVersions.versionNumber,
      requiredForCompletion: assessmentVersions.requiredForCompletion,
    }).from(assessmentVersions)
      .where(and(
        eq(assessmentVersions.courseVersionId, enrollment.courseVersionId),
        eq(assessmentVersions.isPublished, true),
      ))
      .orderBy(desc(assessmentVersions.versionNumber));
    const latestVersionByAssessment = new Map<string, typeof publishedVersions[number]>();
    for (const version of publishedVersions) {
      if (!latestVersionByAssessment.has(version.assessmentId)) {
        latestVersionByAssessment.set(version.assessmentId, version);
      }
    }
    const requiredVersions = [...latestVersionByAssessment.values()].filter((version) => version.requiredForCompletion);
    const passedAttempts = requiredVersions.length === 0 ? [] : await tx.select({
      assessmentVersionId: assessmentAttempts.assessmentVersionId,
    }).from(assessmentAttempts)
      .where(and(
        eq(assessmentAttempts.enrollmentId, enrollment.id),
        eq(assessmentAttempts.status, 'graded'),
        eq(assessmentAttempts.passed, true),
        inArray(assessmentAttempts.assessmentVersionId, requiredVersions.map((version) => version.id)),
      ));
    const passedVersionIds = new Set(passedAttempts.map((attempt) => attempt.assessmentVersionId));
    const remainingAssessmentVersionIds = requiredVersions
      .map((version) => version.id)
      .filter((id) => !passedVersionIds.has(id));
    const eligible = lessonsComplete && remainingAssessmentVersionIds.length === 0 && enrollment.status !== 'cancelled' && enrollment.status !== 'expired';

    let nextStatus = enrollment.status;
    let completedAt = enrollment.completedAt;
    if (eligible && enrollment.status !== 'completed') {
      nextStatus = 'completed';
      completedAt = new Date();
      await tx.update(enrollments).set({
        status: 'completed',
        completedAt,
        updatedAt: new Date(),
      }).where(eq(enrollments.id, enrollment.id));
    } else if (!eligible && enrollment.status === 'completed') {
      nextStatus = 'active';
      completedAt = null;
      await tx.update(enrollments).set({
        status: 'active',
        completedAt: null,
        updatedAt: new Date(),
      }).where(eq(enrollments.id, enrollment.id));
    }

    const [existingCertificate] = await tx.select({
      id: certificates.id,
      certificateNumber: certificates.certificateNumber,
      issuedAt: certificates.issuedAt,
      revokedAt: certificates.revokedAt,
    }).from(certificates)
      .where(eq(certificates.enrollmentId, enrollment.id))
      .limit(1);
    if (!eligible && existingCertificate && existingCertificate.revokedAt === null) {
      const [revoked] = await tx.update(certificates).set({ revokedAt: new Date() })
        .where(eq(certificates.id, existingCertificate.id))
        .returning({
          id: certificates.id,
          certificateNumber: certificates.certificateNumber,
          issuedAt: certificates.issuedAt,
          revokedAt: certificates.revokedAt,
        });
      return {
        enrollment: { ...enrollment, status: nextStatus, completedAt },
        eligible,
        lessons: { total: courseLessons.length, completed: completedLessonIds.size, remainingLessonIds },
        assessments: { required: requiredVersions.length, passed: passedVersionIds.size, remainingAssessmentVersionIds },
        certificate: revoked ?? existingCertificate,
      };
    }

    return {
      enrollment: { ...enrollment, status: nextStatus, completedAt },
      eligible,
      lessons: { total: courseLessons.length, completed: completedLessonIds.size, remainingLessonIds },
      assessments: { required: requiredVersions.length, passed: passedVersionIds.size, remainingAssessmentVersionIds },
      certificate: existingCertificate ?? null,
    };
  });
}
