import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth, type User } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '';
export const firebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId);
let firebaseAuth: Auth | null = null;
if (firebaseConfigured) {
  const app = getApps()[0] || initializeApp(firebaseConfig);
  firebaseAuth = getAuth(app);
}
export const auth = firebaseAuth;
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type ApiOptions = {
  method?: string;
  body?: unknown;
  user?: User | null;
  token?: string;
  turnstileToken?: string | null;
};

export async function apiFetch<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  else if (options.user) headers.set('Authorization', `Bearer ${await options.user.getIdToken()}`);
  if (options.turnstileToken) headers.set('cf-turnstile-response', options.turnstileToken);

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(path.startsWith('/api') ? path : `/api${path}`, {
      method: options.method || (body ? 'POST' : 'GET'),
      headers,
      body,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Network error. Check your connection and try again.');
  }
  const result = await response.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!response.ok) throw new ApiError(response.status, result.error || 'Request failed. Please try again.', result.code || '');
  return result;
}

export function firebaseConfigHint(): string {
  return 'Add your Firebase web app values to .env, enable Google sign-in in Firebase Authentication, and add this site to Authorized domains.';
}
