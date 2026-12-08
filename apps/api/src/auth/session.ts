import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { db } from '@edusphere/database/client';
import { authSessions, userRoles, users } from '@edusphere/database/schema';
import type { AuthPrincipal } from './types.js';

export const SESSION_COOKIE_NAME = 'edusphere_session';
export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export function createSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function readSessionToken(cookieHeader?: string): string | null {
  if (!cookieHeader) return null;
  const prefix = SESSION_COOKIE_NAME + '=';
  const cookie = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  if (!cookie) return null;
  const token = cookie.slice(prefix.length);
  return token.length >= 32 && token.length <= 128 ? token : null;
}

function cookieAttributes(maxAgeSeconds: number): string[] {
  const attributes = ['Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + String(maxAgeSeconds)];
  if (process.env.NODE_ENV === 'production') attributes.push('Secure');
  return attributes;
}

export function setSessionCookie(response: Response, token: string, expiresAt: Date): void {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  response.append('Set-Cookie', SESSION_COOKIE_NAME + '=' + token + '; ' + cookieAttributes(maxAge).join('; '));
}

export function clearSessionCookie(response: Response): void {
  const attributes = cookieAttributes(0);
  attributes.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  response.append('Set-Cookie', SESSION_COOKIE_NAME + '=; ' + attributes.join('; '));
}

export async function findPrincipalByToken(token: string): Promise<AuthPrincipal | null> {
  const now = new Date();
  const tokenHash = hashSessionToken(token);

  const [session] = await db
    .select({
      sessionId: authSessions.id,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
    })
    .from(authSessions)
    .innerJoin(users, eq(authSessions.userId, users.id))
    .where(
      and(
        eq(authSessions.tokenHash, tokenHash),
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, now),
        eq(users.status, 'active'),
      ),
    )
    .limit(1);

  if (!session) return null;

  const roleRows = await db
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(eq(userRoles.userId, session.userId));

  return { ...session, roles: roleRows.map((row) => row.role) };
}
