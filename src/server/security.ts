import type { Env } from './types';

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = 'request_error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  const out = new Headers(headers);
  out.set('Content-Type', 'application/json; charset=utf-8');
  out.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(data), { status, headers: out });
}

export function fail(status: number, message: string, code?: string): Response {
  return json({ error: message, code: code ?? 'request_error' }, status);
}

export async function readJson<T extends Record<string, unknown> = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    const value = await request.json();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value as T;
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function asString(value: unknown, maxLength = 500): string {
  if (typeof value !== 'string') throw new HttpError(400, 'A text value is required.');
  const result = value.trim();
  if (!result || result.length > maxLength) throw new HttpError(400, 'Text is empty or too long.');
  return result;
}

export function normalizeName(value: unknown): string {
  if (typeof value !== 'string') throw new HttpError(400, 'Enter a subdomain name.');
  const name = value.trim().toLowerCase();
  if (name.length < 3 || name.length > 30 || !/^[a-z0-9-]+$/.test(name) || name.startsWith('-') || name.endsWith('-')) {
    throw new HttpError(400, 'Use 3–30 letters, numbers, or hyphens. A name cannot start or end with a hyphen.');
  }
  return name;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function amountToPaise(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(number) || number <= 0 || number > 100000) throw new HttpError(400, 'Invalid amount.');
  return Math.round(number * 100);
}

export function paiseToRupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((n) => n.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(digest);
}

export function getRemoteIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

export async function enforceRateLimit(
  request: Request,
  env: Env,
  bucket: string,
  limit: number,
  windowSeconds: number,
  uid = '',
): Promise<void> {
  if (!env.RATE_LIMIT_SALT) throw new HttpError(503, 'Rate limiting is not configured.');
  const keyHash = await sha256Hex(`${env.RATE_LIMIT_SALT}:${getRemoteIp(request)}:${uid}:${bucket}`);
  const bucketKey = `${bucket}:${keyHash}`;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits(bucket_key, window_start, hit_count, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(bucket_key) DO UPDATE SET
       hit_count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.hit_count + 1 ELSE 1 END,
       window_start = excluded.window_start,
       updated_at = excluded.updated_at
     RETURNING hit_count`,
  ).bind(bucketKey, windowStart, now).first<{ hit_count: number }>();

  if (!row || row.hit_count > limit) {
    throw new HttpError(429, 'Too many requests. Please wait a little and try again.', 'rate_limited');
  }
}

export async function requireTurnstile(request: Request, env: Env, expectedAction: string): Promise<void> {
  const token = request.headers.get('cf-turnstile-response')?.trim();
  if (!env.TURNSTILE_SECRET_KEY) throw new HttpError(503, 'Turnstile is not configured yet.');
  if (!token || token.length > 4096) throw new HttpError(400, 'Please complete the security check.');

  const payload = new FormData();
  payload.set('secret', env.TURNSTILE_SECRET_KEY);
  payload.set('response', token);
  const ip = getRemoteIp(request);
  if (ip !== 'unknown') payload.set('remoteip', ip);

  let response: Response;
  try {
    response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: payload,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new HttpError(503, 'Security check is temporarily unavailable.');
  }
  const result = await response.json().catch(() => null) as {
    success?: boolean;
    hostname?: string;
    action?: string;
  } | null;
  if (!response.ok || !result?.success) throw new HttpError(403, 'Security check failed. Please try again.', 'turnstile_failed');
  if (result.action !== expectedAction) {
    throw new HttpError(403, 'Security check action did not match.', 'turnstile_action_mismatch');
  }
  const expectedHost = (() => {
    try { return new URL(env.SITE_URL).hostname.toLowerCase(); } catch { return ''; }
  })();
  if (expectedHost && result.hostname && result.hostname.toLowerCase() !== expectedHost && !result.hostname.endsWith(`.${expectedHost}`)) {
    throw new HttpError(403, 'Security check came from an unexpected site.', 'turnstile_host_mismatch');
  }
}

export function safeUrl(value: unknown, allowedHosts: string[] = []): string {
  if (typeof value !== 'string' || value.length > 2048) throw new HttpError(400, 'Invalid image URL.');
  let url: URL;
  try { url = new URL(value); } catch { throw new HttpError(400, 'Invalid image URL.'); }
  if (url.protocol !== 'https:' || (allowedHosts.length && !allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)))) {
    throw new HttpError(400, 'Use a secure image URL from the approved image host.');
  }
  return url.toString();
}
