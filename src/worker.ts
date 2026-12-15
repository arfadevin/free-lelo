import type { Env } from './server/types';
import { handleApi } from './server/api';
import { runExpirySweep } from './server/expiry';
import { json } from './server/security';

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'X-DNS-Prefetch-Control': 'off',
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
  if (headers.get('content-type')?.includes('text/html')) {
    headers.set('Content-Security-Policy', [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self' https://accounts.google.com",
      "frame-ancestors 'self'",
      "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://apis.google.com https://accounts.google.com https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://*.ibb.co https://ibb.co https://lh3.googleusercontent.com",
      "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://accounts.google.com https://challenges.cloudflare.com",
      "frame-src https://accounts.google.com https://challenges.cloudflare.com",
      "object-src 'none'",
      "upgrade-insecure-requests",
    ].join('; '));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        return withSecurityHeaders(await handleApi(request, env));
      } catch (error) {
        // API handler catches known errors; this is a final fail-closed boundary.
        console.error('Unhandled API failure', error instanceof Error ? error.message : 'unknown');
        return withSecurityHeaders(json({ error: 'Something went wrong. Please try again.', code: 'internal_error' }, 500));
      }
    }
    return withSecurityHeaders(await env.ASSETS.fetch(request));
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runExpirySweep(env));
  },
};
