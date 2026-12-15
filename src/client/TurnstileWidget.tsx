import { useEffect, useRef } from 'react';
import { turnstileSiteKey } from './api';

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: Record<string, unknown>) => string;
      remove: (widgetId: string) => void;
      reset: (widgetId?: string) => void;
    };
  }
}

let loader: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile-script]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Turnstile failed to load')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.dataset.turnstileScript = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Turnstile failed to load'));
    document.head.appendChild(script);
  });
  return loader;
}

export default function TurnstileWidget({ action, onToken, resetKey = 0 }: {
  action: string;
  onToken: (token: string | null) => void;
  resetKey?: number;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const callback = useRef(onToken);
  callback.current = onToken;

  useEffect(() => {
    if (!turnstileSiteKey || !container.current) return;
    let mounted = true;
    let widgetId: string | null = null;
    loadTurnstile().then(() => {
      if (!mounted || !container.current || !window.turnstile) return;
      widgetId = window.turnstile.render(container.current, {
        sitekey: turnstileSiteKey,
        action,
        theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
        callback: (token: string) => callback.current(token),
        'expired-callback': () => callback.current(null),
        'error-callback': () => callback.current(null),
      });
    }).catch(() => callback.current(null));
    return () => {
      mounted = false;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
      callback.current(null);
    };
  }, [action, resetKey]);

  if (!turnstileSiteKey) {
    return <div className="challenge-placeholder"><span className="challenge-dot" /> Turnstile site key will appear here after setup.</div>;
  }
  return <div className="turnstile-wrap"><div ref={container} /></div>;
}
