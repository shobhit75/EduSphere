import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from 'node:crypto';
import { Router } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import { auditLogs, authSessions, userRoles, users } from '@edusphere/database/schema';
import { setSessionCookie, SESSION_DURATION_MS } from './session.js';

const router = Router();
const STATE_COOKIE = 'edusphere_oidc_state';
const STATE_MAX_AGE_SECONDS = 600;

type ProviderMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};

type AuthProviderConfig = {
  mode: 'local' | 'hybrid' | 'oidc';
  localPasswordEnabled: boolean;
  oidcEnabled: boolean;
  providerName: string;
};

function configured(): boolean {
  return Boolean(
    process.env.OIDC_ISSUER_URL?.trim() &&
    process.env.OIDC_CLIENT_ID?.trim() &&
    process.env.OIDC_CLIENT_SECRET?.trim(),
  );
}

export function getAuthProviderConfig(): AuthProviderConfig {
  const requestedMode = process.env.AUTH_MODE;
  const mode = requestedMode === 'oidc' || requestedMode === 'hybrid' || requestedMode === 'local'
    ? requestedMode
    : configured() ? 'hybrid' : 'local';
  const available = configured();
  // Never lock an operator out by setting AUTH_MODE=oidc before credentials exist.
  const activeMode = mode === 'oidc' && !available ? 'local' : mode;
  return {
    mode: activeMode,
    localPasswordEnabled: activeMode !== 'oidc',
    oidcEnabled: available && activeMode !== 'local',
    providerName: process.env.OIDC_PROVIDER_NAME?.trim() || 'Organization account',
  };
}

export function isLocalPasswordEnabled(): boolean {
  return getAuthProviderConfig().localPasswordEnabled;
}

function issuerUrl(): string {
  return process.env.OIDC_ISSUER_URL!.trim().replace(/\/$/, '');
}

function callbackUrl(): string {
  return process.env.OIDC_REDIRECT_URI?.trim() ||
    (process.env.API_PUBLIC_URL?.trim() || 'http://localhost:4000') + '/api/v1/auth/oidc/callback';
}

function safeNextPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/workspace';
  }
  return value.slice(0, 1000);
}

function stateCookieAttributes(maxAge: number): string {
  return [
    'Path=/api/v1/auth/oidc/callback',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=' + String(maxAge),
    ...(process.env.NODE_ENV === 'production' ? ['Secure'] : []),
  ].join('; ');
}

function signState(payload: string): string {
  return createHmac('sha256', process.env.OIDC_CLIENT_SECRET!)
    .update(payload, 'utf8')
    .digest('base64url');
}

function readStateCookie(cookieHeader?: string): string | null {
  if (!cookieHeader) return null;
  const entry = cookieHeader.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(STATE_COOKIE + '='));
  return entry ? entry.slice(STATE_COOKIE.length + 1) : null;
}

function decodeStateCookie(value: string | null): {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  issuedAt: number;
} | null {
  if (!value) return null;
  const separator = value.lastIndexOf('.');
  if (separator <= 0) return null;
  const payload = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = signState(payload);
  const expectedBuffer = Buffer.from(expected);
  const signatureBuffer = Buffer.from(signature);
  if (expectedBuffer.length !== signatureBuffer.length || !timingSafeEqual(expectedBuffer, signatureBuffer)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.verifier !== 'string' ||
      typeof parsed.next !== 'string' ||
      typeof parsed.issuedAt !== 'number' ||
      Date.now() - parsed.issuedAt > STATE_MAX_AGE_SECONDS * 1000 ||
      parsed.issuedAt > Date.now() + 30_000
    ) return null;
    return {
      state: parsed.state,
      nonce: parsed.nonce,
      verifier: parsed.verifier,
      next: safeNextPath(parsed.next),
      issuedAt: parsed.issuedAt,
    };
  } catch {
    return null;
  }
}

let metadataCache: ProviderMetadata | null = null;

async function discoverProvider(): Promise<ProviderMetadata> {
  if (metadataCache?.issuer === issuerUrl()) return metadataCache;
  const response = await fetch(issuerUrl() + '/.well-known/openid-configuration', {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('The identity provider discovery endpoint could not be reached.');
  const data = await response.json() as Partial<ProviderMetadata>;
  if (
    typeof data.issuer !== 'string' ||
    typeof data.authorization_endpoint !== 'string' ||
    typeof data.token_endpoint !== 'string' ||
    typeof data.jwks_uri !== 'string' ||
    data.issuer.replace(/\/$/, '') !== issuerUrl()
  ) {
    throw new Error('The identity provider returned invalid OpenID Connect metadata.');
  }
  metadataCache = data as ProviderMetadata;
  return metadataCache;
}

function decodeJwtPart(value: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>;
}

async function verifyIdToken(
  idToken: string,
  metadata: ProviderMetadata,
  expectedNonce: string,
): Promise<{ subject: string; email: string; displayName: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('The identity provider returned an invalid ID token.');
  const header = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new Error('The identity provider must sign ID tokens with an advertised RS256 key.');
  }

  const jwksResponse = await fetch(metadata.jwks_uri, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!jwksResponse.ok) throw new Error('The identity provider signing keys could not be loaded.');
  const jwks = await jwksResponse.json() as { keys?: Array<Record<string, unknown>> };
  const jwk = jwks.keys?.find((key) => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw new Error('The identity provider signing key was not found.');

  const publicKey = createPublicKey({ key: jwk as never, format: 'jwk' });
  const validSignature = verifySignature(
    'RSA-SHA256',
    Buffer.from(parts[0] + '.' + parts[1]),
    publicKey,
    Buffer.from(parts[2], 'base64url'),
  );
  if (!validSignature) throw new Error('The identity provider ID token signature is invalid.');

  const nowSeconds = Math.floor(Date.now() / 1000);
  const audience = claims.aud;
  const audienceMatches = audience === process.env.OIDC_CLIENT_ID ||
    (Array.isArray(audience) && audience.includes(process.env.OIDC_CLIENT_ID));
  if (
    claims.iss !== metadata.issuer ||
    !audienceMatches ||
    typeof claims.exp !== 'number' ||
    claims.exp <= nowSeconds ||
    (typeof claims.nbf === 'number' && claims.nbf > nowSeconds + 30) ||
    claims.nonce !== expectedNonce ||
    typeof claims.sub !== 'string' ||
    !claims.sub
  ) {
    throw new Error('The identity provider ID token did not pass issuer, audience, expiry, nonce, or subject validation.');
  }

  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
  if (!emailVerified || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
    throw new Error('The identity provider must return a verified email address.');
  }
  const name = typeof claims.name === 'string' ? claims.name.trim() : '';
  const preferredUsername = typeof claims.preferred_username === 'string' ? claims.preferred_username.trim() : '';
  const displayName = (name || preferredUsername || email.split('@')[0]).slice(0, 120);
  return { subject: claims.sub, email, displayName: displayName.length >= 2 ? displayName : 'Learner' };
}

function failureRedirect(): string {
  return new URL('/login?error=external_login_failed', process.env.WEB_ORIGIN ?? 'http://localhost:3000').toString();
}

router.get('/config', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.status(200).json({ data: { auth: getAuthProviderConfig() } });
});

router.get('/oidc/login', async (request, response, next) => {
  try {
    const config = getAuthProviderConfig();
    if (!config.oidcEnabled) {
      response.status(404).json({ error: { code: 'OIDC_NOT_CONFIGURED', message: 'External sign-in is not configured yet.' } });
      return;
    }

    const metadata = await discoverProvider();
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const payload = Buffer.from(JSON.stringify({
      state, nonce, verifier, next: safeNextPath(request.query.next), issuedAt: Date.now(),
    })).toString('base64url');
    response.append('Set-Cookie', STATE_COOKIE + '=' + payload + '.' + signState(payload) + '; ' + stateCookieAttributes(STATE_MAX_AGE_SECONDS));

    const authorizationUrl = new URL(metadata.authorization_endpoint);
    authorizationUrl.searchParams.set('response_type', 'code');
    authorizationUrl.searchParams.set('client_id', process.env.OIDC_CLIENT_ID!);
    authorizationUrl.searchParams.set('redirect_uri', callbackUrl());
    authorizationUrl.searchParams.set('scope', 'openid profile email');
    authorizationUrl.searchParams.set('state', state);
    authorizationUrl.searchParams.set('nonce', nonce);
    authorizationUrl.searchParams.set('code_challenge', challenge);
    authorizationUrl.searchParams.set('code_challenge_method', 'S256');
    response.redirect(302, authorizationUrl.toString());
  } catch (error) {
    next(error);
  }
});

router.get('/oidc/callback', async (request, response) => {
  response.append('Set-Cookie', STATE_COOKIE + '=; ' + stateCookieAttributes(0) + '; Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  try {
    const state = decodeStateCookie(readStateCookie(request.headers.cookie));
    const returnedState = typeof request.query.state === 'string' ? request.query.state : '';
    const code = typeof request.query.code === 'string' ? request.query.code : '';
    if (!state || !returnedState || state.state !== returnedState || !code || request.query.error) {
      response.redirect(302, failureRedirect());
      return;
    }

    const metadata = await discoverProvider();
    const tokenForm = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl(),
      client_id: process.env.OIDC_CLIENT_ID!,
      code_verifier: state.verifier,
    });
    const tokenHeaders: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    };
    if (process.env.OIDC_TOKEN_AUTH_METHOD === 'client_secret_basic') {
      tokenHeaders.Authorization = 'Basic ' + Buffer.from(
        encodeURIComponent(process.env.OIDC_CLIENT_ID!) + ':' + encodeURIComponent(process.env.OIDC_CLIENT_SECRET!),
      ).toString('base64');
    } else {
      tokenForm.set('client_secret', process.env.OIDC_CLIENT_SECRET!);
    }
    const tokenResponse = await fetch(metadata.token_endpoint, {
      method: 'POST',
      headers: tokenHeaders,
      body: tokenForm,
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenResponse.ok) throw new Error('The identity provider rejected the authorization-code exchange.');
    const tokenPayload = await tokenResponse.json() as { id_token?: unknown };
    if (typeof tokenPayload.id_token !== 'string') throw new Error('The identity provider did not return an ID token.');

    const identity = await verifyIdToken(tokenPayload.id_token, metadata, state.nonce);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const ipAddress = request.ip?.slice(0, 64) ?? null;
    const userAgent = request.get('user-agent')?.slice(0, 1000) ?? null;

    await db.transaction(async (tx) => {
      let [user] = await tx.select().from(users).where(and(
        eq(users.oidcIssuer, metadata.issuer),
        eq(users.oidcSubject, identity.subject),
      )).limit(1);

      if (!user) {
        const [emailUser] = await tx.select().from(users)
          .where(sql`lower(${users.email}) = ${identity.email}`).limit(1);
        if (emailUser) {
          if (
            (emailUser.oidcIssuer && emailUser.oidcIssuer !== metadata.issuer) ||
            (emailUser.oidcSubject && emailUser.oidcSubject !== identity.subject)
          ) throw new Error('This email is already linked to a different external identity.');
          [user] = await tx.update(users).set({
            oidcIssuer: metadata.issuer,
            oidcSubject: identity.subject,
            emailVerifiedAt: emailUser.emailVerifiedAt ?? new Date(),
            updatedAt: new Date(),
          }).where(eq(users.id, emailUser.id)).returning();
        } else {
          [user] = await tx.insert(users).values({
            email: identity.email,
            displayName: identity.displayName,
            passwordHash: null,
            status: 'active',
            emailVerifiedAt: new Date(),
            oidcIssuer: metadata.issuer,
            oidcSubject: identity.subject,
          }).returning();
          await tx.insert(userRoles).values({ userId: user.id, role: 'learner' }).onConflictDoNothing();
        }
      }

      if (!user || user.status !== 'active') throw new Error('This EduSphere account is not available.');
      await tx.insert(userRoles).values({ userId: user.id, role: 'learner' }).onConflictDoNothing();
      await tx.insert(authSessions).values({
        userId: user.id,
        tokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
        userAgent,
        ipAddress,
        expiresAt,
      });
      await tx.insert(auditLogs).values({
        actorId: user.id,
        action: 'auth.oidc_login',
        entityType: 'user',
        entityId: user.id,
        context: { issuer: metadata.issuer },
      });
    });

    setSessionCookie(response, token, expiresAt);
    response.redirect(302, new URL(state.next, process.env.WEB_ORIGIN ?? 'http://localhost:3000').toString());
  } catch (error) {
    console.error('External sign-in failed:', error instanceof Error ? error.message : 'unknown error');
    response.redirect(302, failureRedirect());
  }
});

export { router as oidcRouter };
