import pg from 'pg';

const { Client } = pg;
const client = new Client({ connectionString: process.env.DATABASE_URL });

async function main() {
  await client.connect();
  try {
    const result = await client.query(`
      SELECT
        (SELECT count(*) FROM users WHERE email IN ('instructor@edusphere.local', 'learner@edusphere.local')) AS demo_users,
        (SELECT count(*) FROM courses WHERE slug = 'sample-data-literacy') AS demo_courses,
        (SELECT count(*) FROM enrollments e JOIN users u ON u.id = e.user_id WHERE u.email = 'learner@edusphere.local') AS learner_enrollments,
        (SELECT count(*) FROM lesson_progress) AS progress_rows,
        (SELECT count(*) FROM assessment_questions) AS questions
    `);
    const row = result.rows[0];
    const expected = { demo_users: 2, demo_courses: 1, learner_enrollments: 1, progress_rows: 1, questions: 1 };
    for (const [key, value] of Object.entries(expected)) {
      if (Number(row[key]) !== value) throw new Error(key + ': expected ' + value + ', received ' + row[key]);
    }
    console.log('Seed data verified:', row);
  } finally {
    await client.end();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
