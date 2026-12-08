import { and, eq, isNull } from 'drizzle-orm';
import { closeDatabase, db } from '@edusphere/database/client';
import { courseMembers, courses, userRoles, users } from '@edusphere/database/schema';
import { hashPassword, isPasswordLengthValid } from './password.js';

const demoPassword = process.env.EDUSPHERE_DEMO_PASSWORD;
const databaseUrl = process.env.DATABASE_URL;

function assertLocalDemoConfiguration(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo accounts cannot be provisioned when NODE_ENV=production.');
  }
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required. Configure the local database in the repository .env file.');
  }
  const hostname = new URL(databaseUrl).hostname.replace(/^\[|\]$/g, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) {
    throw new Error('Demo accounts may only be provisioned against a local database (localhost, 127.0.0.1, or ::1).');
  }
  if (!demoPassword || !isPasswordLengthValid(demoPassword)) {
    throw new Error('Set EDUSPHERE_DEMO_PASSWORD in .env to a local-only password containing 12–128 characters.');
  }
}

const demoAccounts = [
  { email: 'instructor@edusphere.local', displayName: 'Demo Instructor', role: 'instructor' as const },
  { email: 'learner@edusphere.local', displayName: 'Demo Learner', role: 'learner' as const },
  { email: 'assessor@edusphere.local', displayName: 'Demo Assessor', role: 'assessor' as const },
];

async function provisionDemoAccounts(): Promise<void> {
  assertLocalDemoConfiguration();
  const passwordHashes = await Promise.all(demoAccounts.map(() => hashPassword(demoPassword!)));

  try {
    await db.transaction(async (tx) => {
      const userIds = new Map<string, string>();

      for (const [index, account] of demoAccounts.entries()) {
        const [existing] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, account.email))
          .limit(1);

        let userId: string;
        if (existing) {
          userId = existing.id;
          await tx.update(users).set({
            displayName: account.displayName,
            passwordHash: passwordHashes[index],
            status: 'active',
            updatedAt: new Date(),
          }).where(eq(users.id, userId));
        } else {
          const [created] = await tx.insert(users).values({
            email: account.email,
            displayName: account.displayName,
            passwordHash: passwordHashes[index],
            status: 'active',
          }).returning({ id: users.id });
          userId = created.id;
        }

        await tx.insert(userRoles).values({ userId, role: account.role }).onConflictDoNothing();
        userIds.set(account.role, userId);
      }

      const instructorId = userIds.get('instructor')!;
      const assessorId = userIds.get('assessor')!;
      const ownedCourses = await tx
        .select({ id: courses.id })
        .from(courses)
        .where(and(eq(courses.ownerId, instructorId), isNull(courses.deletedAt)));

      if (ownedCourses.length === 0) {
        throw new Error('No active courses are owned by the demo instructor. Run npm run db:seed first.');
      }

      await tx.insert(courseMembers).values(ownedCourses.map((course) => ({
        courseId: course.id,
        userId: instructorId,
        role: 'instructor' as const,
        grantedBy: instructorId,
      }))).onConflictDoNothing();

      await tx.insert(courseMembers).values(ownedCourses.map((course) => ({
        courseId: course.id,
        userId: assessorId,
        role: 'assessor' as const,
        grantedBy: instructorId,
      }))).onConflictDoNothing();
    });

    console.log('Local EduSphere demo accounts are ready:');
    for (const account of demoAccounts) console.log(' - ' + account.email + ' (' + account.role + ')');
    console.log('All three accounts use EDUSPHERE_DEMO_PASSWORD from .env.');
    console.log('The demo assessor is assigned to active courses owned by the demo instructor.');
  } finally {
    await closeDatabase();
  }
}

provisionDemoAccounts().catch((error: unknown) => {
  console.error('Could not provision local EduSphere demo accounts:', error);
  process.exitCode = 1;
});
