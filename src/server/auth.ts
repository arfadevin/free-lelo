import { decodeProtectedHeader, importX509, jwtVerify } from 'jose';
import type { Env, Principal } from './types';
import { HttpError, isValidEmail } from './security';

type FirebaseClaims = {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  firebase?: { sign_in_provider?: string };
};

type CertCache = { expiresAt: number; certs: Record<string, string> };
let certCache: CertCache | null = null;

async function loadFirebaseCerts(): Promise<Record<string, string>> {
  if (certCache && certCache.expiresAt > Date.now()) return certCache.certs;
  const response = await fetch('https://www.googleapis.com/service_accounts/v1/metadata/x509/securetoken@system.gserviceaccount.com', {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new HttpError(503, 'Google login verification is temporarily unavailable.');
  const certs = await response.json() as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const seconds = Number(cacheControl.match(/max-age=(\d+)/)?.[1] || 300);
  certCache = { certs, expiresAt: Date.now() + Math.max(60, Math.min(seconds, 3600)) * 1000 };
  return certs;
}

export async function verifyFirebaseToken(token: string, env: Env): Promise<Principal> {
  if (!env.FIREBASE_PROJECT_ID || env.FIREBASE_PROJECT_ID.startsWith('replace-')) {
    throw new HttpError(503, 'Firebase Authentication is not configured yet.');
  }
  if (token.length > 16384) throw new HttpError(401, 'Invalid sign-in token.');
  let kid = '';
  try { kid = decodeProtectedHeader(token).kid || ''; } catch { throw new HttpError(401, 'Invalid sign-in token.'); }
  if (!kid) throw new HttpError(401, 'Invalid sign-in token.');

  const certs = await loadFirebaseCerts();
  const cert = certs[kid];
  if (!cert) {
    certCache = null;
    const refreshed = await loadFirebaseCerts();
    if (!refreshed[kid]) throw new HttpError(401, 'Sign-in token key is not recognized.');
    return verifyWithCert(token, refreshed[kid], env);
  }
  return verifyWithCert(token, cert, env);
}

async function verifyWithCert(token: string, cert: string, env: Env): Promise<Principal> {
  try {
    const key = await importX509(cert, 'RS256');
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['RS256'],
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
      clockTolerance: 5,
    });
    const claims = payload as typeof payload & FirebaseClaims;
    const uid = claims.sub || '';
    const email = (claims.email || '').trim().toLowerCase();
    if (!uid || uid.length > 128 || !isValidEmail(email) || claims.email_verified !== true) {
      throw new HttpError(401, 'Use a verified Google account to continue.');
    }
    if (claims.firebase?.sign_in_provider !== 'google.com') {
      throw new HttpError(401, 'Please sign in with Google.');
    }
    const allowedAdmins = (env.ADMIN_EMAILS || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
    return {
      uid,
      email,
      displayName: typeof claims.name === 'string' ? claims.name.slice(0, 120) : '',
      photoUrl: typeof claims.picture === 'string' ? claims.picture.slice(0, 2048) : null,
      isAdmin: allowedAdmins.includes(email),
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, 'Your Google sign-in expired. Please sign in again.', 'invalid_firebase_token');
  }
}

export async function authenticate(request: Request, env: Env): Promise<Principal> {
  const value = request.headers.get('authorization') || '';
  const match = value.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new HttpError(401, 'Sign in to continue.', 'authentication_required');
  const principal = await verifyFirebaseToken(match[1], env);
  const user = await env.DB.prepare('SELECT is_banned FROM users WHERE uid = ? LIMIT 1').bind(principal.uid).first<{ is_banned: number }>();
  if (!user) throw new HttpError(401, 'Finish Google sign-in before continuing.', 'session_required');
  if (user.is_banned) throw new HttpError(403, 'This account has been suspended. Contact support if you think this is an error.', 'account_banned');
  return principal;
}

export async function authenticateAdmin(request: Request, env: Env): Promise<Principal> {
  const principal = await authenticate(request, env);
  if (!principal.isAdmin) throw new HttpError(403, 'Admin access is required.', 'admin_required');
  return principal;
}
