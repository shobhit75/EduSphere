'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';

export default function WorkspacePage() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;

    authRequest<{ user: AuthUser }>('me')
      .then((result) => {
        if (active) setUser(result.user);
      })
      .catch(() => {
        if (active) router.replace('/login');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [router]);

  async function signOut() {
    setSigningOut(true);
    try {
      await authRequest('logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
      setSigningOut(false);
    }
  }

  if (loading || !user) {
    return (
      <main className="workspace-loading">
        <div className="brand-mark">E</div>
        <p>{loading ? 'Checking your session…' : 'Redirecting to sign in…'}</p>
      </main>
    );
  }

  return (
    <main className="workspace-shell">
      <header className="workspace-header">
        <Link className="brand" href="/">
          <span className="brand-mark">E</span>
          <span>EduSphere</span>
        </Link>
        <button className="quiet-button" onClick={signOut} disabled={signingOut}>
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </header>

      <section className="workspace-welcome">
        <p className="eyebrow">Your learning space</p>
        <h1>Welcome, {user.displayName.split(' ')[0]}.</h1>
        <p>
          You are signed in as <strong>{user.email}</strong>. Your session and account
          roles are being checked by the EduSphere API.
        </p>
        <div className="role-list" aria-label="Your roles">
          {user.roles.map((role) => (
            <span className="role-chip" key={role}>{role.replaceAll('_', ' ')}</span>
          ))}
        </div>
      </section>

      <section className="workspace-next">
        <div>
          <p className="eyebrow">Next up</p>
          <h2>Pick up where you left off.</h2>
          <p>
            Your account and session are real and stored by the backend. The catalog, enrollment, lesson access, and saved progress now work together.
            Open your learning dashboard to continue an enrolled course.
          </p>
        </div>
        <div className="workspace-progress">
          <span className="workspace-progress-number">01</span>
          <span>Account and session</span>
          <strong>Connected</strong>
        </div>
      </section>

      <div className="workspace-actions">
        {user.roles.includes('learner') && <Link className="primary-link" href="/workspace/learning">Open my learning dashboard <span aria-hidden="true">↗</span></Link>}
        <Link className="quiet-button" href="/catalog">Browse published courses <span aria-hidden="true">↗</span></Link>
        {user.roles.some((role) => ['instructor', 'course_author', 'administrator'].includes(role)) && (
          <Link className="quiet-button" href="/instructor/courses">Open instructor course studio</Link>
        )}
        {user.roles.some((role) => ['assessor', 'administrator'].includes(role)) && (
          <Link className="quiet-button" href="/assessor">Open assessor workspace</Link>
        )}
      </div>
      <Link className="back-home" href="/">← Back to EduSphere overview</Link>
    </main>
  );
}
