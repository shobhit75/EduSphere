const modules = [
  {
    number: '01',
    title: 'Course studio',
    description: 'Build courses from topics, lessons, prerequisites, and versioned assessments.',
    audience: 'Instructors and authors',
    state: 'Available',
  },
  {
    number: '02',
    title: 'Learning space',
    description: 'Discover courses, enroll, study lessons, and keep a reliable progress record.',
    audience: 'Learners',
    state: 'Available',
  },
  {
    number: '03',
    title: 'Assessment desk',
    description: 'Take quizzes, submit assignments, review feedback, and track results.',
    audience: 'Learners and assessors',
    state: 'Available',
  },
  {
    number: '04',
    title: 'Learning insights',
    description: 'Understand completion, cohort performance, and transparent at-risk signals.',
    audience: 'Instructors and administrators',
    state: 'In progress',
  },
];

const journey = [
  {
    title: 'Create and publish a course',
    href: '/instructor/courses',
    detail: 'Sign in with an instructor account, create a course, add lessons, and publish.',
  },
  {
    title: 'Discover and enroll',
    href: '/catalog',
    detail: 'Browse published courses and open a course to enroll.',
  },
  {
    title: 'Learn and record progress',
    href: '/workspace/learning',
    detail: 'Your enrolled-course list supplies the enrollment ID and opens the course room.',
  },
  {
    title: 'Attempt and submit work',
    href: '/workspace/learning',
    detail: 'Choose an enrolled course, then start its published assessment. The attempt ID is created automatically.',
  },
  {
    title: 'Grade and give feedback',
    href: '/assessor',
    detail: 'Sign in as an assigned assessor to load the review queue and select a submission.',
  },
  {
    title: 'Verify certificate eligibility',
    href: '/workspace/learning',
    detail: 'Open an enrolled course to check completion requirements and issue a certificate when eligible.',
  },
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
        <nav className="header-actions" aria-label="Account">
          <a className="header-login" href="/login">Sign in</a>
          <a className="header-login" href="/catalog">Browse courses</a>
          <a className="header-register" href="/register">Create account <span aria-hidden="true">↗</span></a>
        </nav>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">A learning platform that follows the whole journey</p>
          <h1>Make every step of learning <em>count.</em></h1>
          <p className="hero-description">
            Move from course creation to enrollment, learning, assessment, feedback,
            and certificate verification through connected, saved workflows.
          </p>
          <div className="hero-actions">
            <a className="primary-link" href="/register">
              Join EduSphere <span aria-hidden="true">↗</span>
            </a>
            <a className="secondary-link" href="/catalog">
              Browse published courses
            </a>
          </div>
        </div>
        <aside className="hero-panel" aria-label="Platform account status">
          <div className="panel-topline">
            <span>Account access</span>
            <span className="status-live">Available</span>
          </div>
          <div className="panel-stat">
            <strong>02</strong>
            <span>Registration and sign-in</span>
          </div>
          <div className="progress-track"><span /></div>
          <p className="panel-footnote">
            Sign-in, course authoring, catalog enrollment, learning progress,
            assessments, grading, and certificate checks have connected entry points.
          </p>
        </aside>
      </section>

      <section className="section-block" id="learning-journey">
        <div className="section-heading">
          <div>
            <p className="eyebrow">One connected experience</p>
            <h2>From course creation to achievement.</h2>
          </div>
          <p>Choose a step. The application loads your records and supplies the IDs as you move through the workflow.</p>
        </div>
        <div className="journey-grid">
          {journey.map((item, index) => (
            <a className="journey-step" href={item.href} key={item.title} aria-label={item.title + '. ' + item.detail}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <p>{item.title}</p>
              <small>{item.detail}</small>
              <strong className="journey-step-action">Open workflow ↗</strong>
            </a>
          ))}
        </div>
      </section>

      <section className="section-block modules-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">The workspace</p>
            <h2>Purpose-built spaces for every role.</h2>
          </div>
          <p>Open a workspace to continue with your signed-in role and saved records.</p>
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
