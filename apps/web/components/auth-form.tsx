'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authRequest, type AuthUser } from '@/lib/auth-api';

type AuthMode = 'login' | 'register';

interface AuthFormProps {
  mode: AuthMode;
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const isRegistration = mode === 'register';
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const result = await authRequest<{ user: AuthUser }>(
        isRegistration ? 'register' : 'login',
        {
          method: 'POST',
          body: JSON.stringify(
            isRegistration
              ? { displayName, email, password }
              : { email, password },
          ),
        },
      );

      if (!result.user) {
        throw new Error('The server did not return an account.');
      }

      const requestedPath = new URLSearchParams(window.location.search).get('next');
      const safeNextPath = requestedPath &&
        requestedPath.startsWith('/') &&
        !requestedPath.startsWith('//') &&
        !requestedPath.includes('\\')
        ? requestedPath
        : '/workspace';
      router.replace(isRegistration ? '/workspace' : safeNextPath);
      router.refresh();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Something went wrong. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-shell">
      <Link className="auth-brand" href="/">
        <span className="brand-mark">E</span>
        <span>EduSphere</span>
      </Link>

      <section className="auth-card" aria-labelledby="auth-title">
        <p className="eyebrow">{isRegistration ? 'Start learning' : 'Welcome back'}</p>
        <h1 id="auth-title">{isRegistration ? 'Create your account.' : 'Sign in to your space.'}</h1>
        <p className="auth-intro">
          {isRegistration
            ? 'Join EduSphere and keep your learning, progress, and feedback together.'
            : 'Continue your courses, follow your progress, and pick up where you left off.'}
        </p>

        <form className="auth-form" onSubmit={handleSubmit}>
          {isRegistration && (
            <label className="field">
              <span>Full name</span>
              <input
                autoComplete="name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                minLength={2}
                maxLength={120}
                required
                placeholder="Your name"
              />
            </label>
          )}

          <label className="field">
            <span>Email address</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={320}
              required
              placeholder="you@example.com"
            />
          </label>

          <label className="field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={isRegistration ? 'new-password' : 'current-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={isRegistration ? 12 : 1}
              maxLength={128}
              required
              placeholder={isRegistration ? 'At least 12 characters' : 'Your password'}
            />
            {isRegistration && (
              <small>Use 12–128 characters. Passwords are never stored in plain text.</small>
            )}
          </label>

          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}

          <button className="auth-submit" type="submit" disabled={submitting}>
            {submitting
              ? 'Please wait…'
              : isRegistration
                ? 'Create learner account'
                : 'Sign in'}
            <span aria-hidden="true">↗</span>
          </button>
        </form>

        <p className="auth-switch">
          {isRegistration ? 'Already have an account?' : 'New to EduSphere?'}{' '}
          <Link href={isRegistration ? '/login' : '/register'}>
            {isRegistration ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
      </section>

      <p className="auth-legal">
        {isRegistration
          ? 'New public accounts start with the learner role. Course staff access is assigned separately.'
          : 'Your session is protected by a server-managed, HttpOnly cookie.'}
      </p>
    </main>
  );
}
