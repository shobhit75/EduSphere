const modules = [
  {
    number: '01',
    title: 'Course studio',
    description: 'Build courses from topics, lessons, prerequisites, and versioned assessments.',
    audience: 'Instructors and authors',
    state: 'Planned',
  },
  {
    number: '02',
    title: 'Learning space',
    description: 'Discover courses, enroll, study lessons, and keep a reliable progress record.',
    audience: 'Learners',
    state: 'Planned',
  },
  {
    number: '03',
    title: 'Assessment desk',
    description: 'Take quizzes, submit assignments, review feedback, and track results.',
    audience: 'Learners and assessors',
    state: 'Planned',
  },
  {
    number: '04',
    title: 'Learning insights',
    description: 'Understand completion, cohort performance, and transparent at-risk signals.',
    audience: 'Instructors and administrators',
    state: 'Planned',
  },
];

const journey = [
  'Create and publish a course',
  'Discover and enroll',
  'Learn and record progress',
  'Attempt and submit work',
  'Grade and give feedback',
  'Verify certificate eligibility',
];

export default function HomePage() {
  return (
    <main className="min-h-screen">
      <header className="site-header">
        <a className="brand" href="/" aria-label="EduSphere home">
          <span className="brand-mark">E</span>
          <span>EduSphere</span>
        </a>
        <span className="header-note">Learning, made connected</span>
        <span className="phase-pill"><span className="status-dot" /> Foundation preview</span>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">A learning platform that follows the whole journey</p>
          <h1>Make every step of learning <em>count.</em></h1>
          <p className="hero-description">
            From the first lesson to the final assessment, EduSphere is being built
            around a clear record of learning, feedback, and achievement.
          </p>
          <a className="primary-link" href="#learning-journey">
            Explore the learning journey <span aria-hidden="true">↗</span>
          </a>
        </div>
        <aside className="hero-panel" aria-label="Platform foundation status">
          <div className="panel-topline">
            <span>Platform status</span>
            <span className="status-live">In foundation</span>
          </div>
          <div className="panel-stat">
            <strong>01</strong>
            <span>Product foundation</span>
          </div>
          <div className="progress-track"><span /></div>
          <p className="panel-footnote">
            The service scaffold is being established. Sign-in, course data, and
            learner actions will be enabled in the upcoming milestones.
          </p>
        </aside>
      </section>

      <section className="section-block" id="learning-journey">
        <div className="section-heading">
          <div>
            <p className="eyebrow">One connected experience</p>
            <h2>From course creation to achievement.</h2>
          </div>
          <p>Each step will be backed by persisted data and server-side rules.</p>
        </div>
        <div className="journey-grid">
          {journey.map((item, index) => (
            <div className="journey-step" key={item}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <p>{item}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section-block modules-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">The workspace</p>
            <h2>Purpose-built spaces for every role.</h2>
          </div>
          <p>These are planned product areas, not active features yet.</p>
        </div>
        <div className="module-grid">
          {modules.map((module) => (
            <article className="module-card" key={module.number}>
              <div className="module-card-top">
                <span>{module.number}</span>
                <span className="module-state">{module.state}</span>
              </div>
              <h3>{module.title}</h3>
              <p>{module.description}</p>
              <div className="module-audience">{module.audience}</div>
            </article>
          ))}
        </div>
      </section>

      <footer className="site-footer">
        <span>EduSphere</span>
        <span>Built around trustworthy learning records.</span>
        <a href="https://github.com/shobhit75/EduSphere">Project repository ↗</a>
      </footer>
    </main>
  );
}
