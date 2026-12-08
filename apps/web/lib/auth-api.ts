const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';

interface ApiErrorPayload {
  error?: {
    message?: string;
  };
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
}

interface AuthResponse {
  user: AuthUser;
  session?: { id: string };
  expiresAt?: string;
}

export async function authRequest<T = AuthResponse>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(API_BASE + '/api/v1/auth/' + path, {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const payload = await response.json().catch(() => null) as { data?: T } & ApiErrorPayload | null;

  if (!response.ok) {
    throw new Error(
      payload?.error?.message ?? 'The request could not be completed. Please try again.',
    );
  }

  if (!payload || !('data' in payload)) {
    throw new Error('The server returned an unexpected response.');
  }

  return payload.data as T;
}

export interface AuthProviderSettings {
  mode: 'local' | 'hybrid' | 'oidc';
  localPasswordEnabled: boolean;
  oidcEnabled: boolean;
  providerName: string;
}

export function oidcLoginUrl(nextPath: string): string {
  return API_BASE + '/api/v1/auth/oidc/login?next=' + encodeURIComponent(nextPath);
}
