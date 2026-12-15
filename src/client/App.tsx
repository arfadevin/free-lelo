import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertCircle, ArrowDownRight, ArrowRight, ArrowUpRight, BadgeCheck, Ban, BookOpen, Check,
  CheckCircle2, ChevronDown, ChevronRight, CircleHelp, Clipboard, Cloud, Copy, CreditCard,
  ExternalLink, Globe2, HeartHandshake, HelpCircle, Home, Layers3, LockKeyhole, LogIn,
  LogOut, Menu, Moon, Plus, Shield, ShieldCheck, Sparkles, Sun, Trash2, UploadCloud,
  UserRound, X, Zap,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { apiFetch, auth, firebaseConfigHint, firebaseConfigured, googleProvider, ApiError } from './api';
import TurnstileWidget from './TurnstileWidget';
import Modal from './Modal';
import AdminPanel from './AdminPanel';
import { copyText, daysLeft, formatDate, money, titleCase } from './format';
import type { AppUser, DnsRecord, GuideScreenshot, SiteConfig, Subdomain } from './types';

const DEFAULT_CONFIG: SiteConfig = {
  siteName: 'Free Lelo', pricePaise: 1400, validityDays: 365, logoUrl: '',
  announcementText: '', announcementImageUrl: '', rootDomain: 'lf1.in',
};

type ToastState = { text: string; kind: 'success' | 'error' | 'info' };

type Navigate = (path: string) => void;

type AppHistoryState = { flApp: true; guard: boolean; path: string };

function useLocationState() {
  const [route, setRoute] = useState(window.location.pathname);
  const [query, setQuery] = useState(window.location.search);
  const routeRef = useRef(window.location.pathname);
  const queryRef = useRef(window.location.search);

  useEffect(() => {
    // Keep one guard history entry beneath the current page so the browser/phone
    // back button navigates within the app and never leaves the site completely.
    const initialUrl = window.location.pathname + window.location.search + window.location.hash;
    const existing = window.history.state as Partial<AppHistoryState> | null;
    if (!existing?.flApp) {
      window.history.replaceState({ flApp: true, guard: true, path: initialUrl }, '', initialUrl);
      window.history.pushState({ flApp: true, guard: false, path: initialUrl }, '', initialUrl);
    }

    const onPopState = () => {
      const state = window.history.state as Partial<AppHistoryState> | null;
      if (!state?.flApp || state.guard) {
        // Back was pressed at the first in-app screen: stay on the current page
        // and re-arm the guard entry instead of letting the browser exit.
        const current = routeRef.current + queryRef.current;
        window.history.pushState({ flApp: true, guard: false, path: current }, '', current);
        return;
      }
      const nextPath = state.path || (window.location.pathname + window.location.search + window.location.hash);
      const nextUrl = new URL(nextPath, window.location.origin);
      routeRef.current = nextUrl.pathname;
      queryRef.current = nextUrl.search;
      setRoute(nextUrl.pathname);
      setQuery(nextUrl.search);
      if (nextUrl.hash) window.setTimeout(() => document.querySelector(nextUrl.hash)?.scrollIntoView({ behavior: 'smooth' }), 80);
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    window.history.pushState({ flApp: true, guard: false, path }, '', path);
    const nextUrl = new URL(path, window.location.origin);
    routeRef.current = nextUrl.pathname;
    queryRef.current = nextUrl.search;
    setRoute(nextUrl.pathname);
    setQuery(nextUrl.search);
    if (nextUrl.hash) window.setTimeout(() => document.querySelector(nextUrl.hash)?.scrollIntoView({ behavior: 'smooth' }), 80);
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  return { route, query, navigate };
}

function Brand({ config, onClick }: { config: SiteConfig; onClick: () => void }) {
  return (
    <button className="brand" onClick={onClick} aria-label="Free Lelo home">
      {config.logoUrl ? <img className="brand-image" src={config.logoUrl} draggable={false} alt="" /> : <span className="brand-mark"><span>f</span><i /></span>}
      <span className="brand-copy"><strong>{config.siteName || 'Free Lelo'}</strong><small>YOUR NAME ON THE WEB</small></span>
    </button>
  );
}

function Header({ config, user, profile, onLogin, onLogout, navigate, dark, toggleTheme }: {
  config: SiteConfig; user: User | null; profile: AppUser | null; onLogin: () => void; onLogout: () => void;
  navigate: Navigate; dark: boolean; toggleTheme: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const links = [
    { label: 'Home', route: '/', icon: Home },
    { label: 'Guides', route: '/guides', icon: BookOpen },
    { label: 'FAQ', route: '/#faq', icon: CircleHelp },
  ];
  const go = (path: string) => { setMenuOpen(false); navigate(path); };
  return (
    <header className="site-header">
      <div className="nav-inner">
        <Brand config={config} onClick={() => go('/')} />
        <nav className={`main-nav ${menuOpen ? 'nav-open' : ''}`} aria-label="Main navigation">
          {links.map((link) => <button key={link.route} onClick={() => go(link.route)} className="nav-link"><link.icon size={16} />{link.label}</button>)}
          <button className="nav-link" onClick={() => go('/report')}><Shield size={16} />Report abuse</button>
        </nav>
        <div className="nav-actions">
          <button className="icon-button theme-toggle" onClick={toggleTheme} aria-label={dark ? 'Use light theme' : 'Use dark theme'}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          {user ? <>
            <button className="nav-dashboard" onClick={() => go('/dashboard')}><UserRound size={16} /><span>Dashboard</span></button>
            {profile?.isAdmin && <button className="admin-shortcut" onClick={() => go('/admin')}>Admin</button>}
            <button className="avatar-button" onClick={onLogout} title={`Sign out ${user.displayName || ''}`}>
              {user.photoURL ? <img src={user.photoURL} alt="" draggable={false} /> : <span>{(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}</span>}
            </button>
          </> : <button className="button button-small button-primary header-login" onClick={onLogin}><LogIn size={16} />Sign in</button>}
          <button className="icon-button menu-toggle" aria-label="Toggle menu" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button>
        </div>
      </div>
    </header>
  );
}

function Footer({ config, navigate }: { config: SiteConfig; navigate: Navigate }) {
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <div className="footer-brand"><Brand config={config} onClick={() => navigate('/')} /><p>Your name, your corner of the internet.<br />Launch with a subdomain, host it your way.</p></div>
        <div className="footer-links"><span className="footer-heading">Explore</span><button onClick={() => navigate('/guides')}>Hosting guides</button><button onClick={() => navigate('/dashboard')}>My dashboard</button><button onClick={() => navigate('/report')}>Report abuse</button></div>
        <div className="footer-links"><span className="footer-heading">Good to know</span><button onClick={() => navigate('/terms')}>Terms of use</button><button onClick={() => navigate('/#faq')}>FAQs</button><span className="footer-small">DNS updates can take a few minutes to a few hours.</span></div>
      </div>
      <div className="footer-bottom"><span>© {new Date().getFullYear()} {config.siteName || 'Free Lelo'} · {config.rootDomain}</span><span className="footer-safe"><ShieldCheck size={14} />Built with safety checks at every step</span></div>
    </footer>
  );
}

function Toast({ toast, dismiss }: { toast: ToastState | null; dismiss: () => void }) {
  if (!toast) return null;
  const Icon = toast.kind === 'error' ? AlertCircle : toast.kind === 'success' ? CheckCircle2 : CircleHelp;
  return <div className={`toast toast-${toast.kind}`} role="status"><Icon size={17} /><span>{toast.text}</span><button onClick={dismiss} aria-label="Dismiss"><X size={15} /></button></div>;
}

function AuthModal({ open, onClose, onSuccess }: { open: boolean; onClose: () => void; onSuccess: (user: User) => void }) {
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (!open) { setChallenge(null); setError(''); setResetKey((value) => value + 1); } }, [open]);

  const login = async () => {
    if (!auth) { setError(firebaseConfigHint()); return; }
    if (!challenge) { setError('Complete the security check first.'); return; }
    setLoading(true); setError('');
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      const token = await credential.user.getIdToken(true);
      await apiFetch('/api/auth/session', { method: 'POST', token, body: {}, turnstileToken: challenge });
      setChallenge(null); setResetKey((value) => value + 1);
      onSuccess(credential.user);
    } catch (cause) {
      const message = cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : 'Google sign-in did not finish.';
      setError(message);
      setChallenge(null); setResetKey((value) => value + 1);
    } finally { setLoading(false); }
  };

  return (
    <Modal open={open} onClose={onClose}>
      <div className="auth-modal-content">
        <span className="modal-kicker"><LockKeyhole size={14} />SECURE GOOGLE SIGN-IN</span>
        <div className="auth-icon"><UserRound size={26} /></div>
        <h2>Welcome to your corner.</h2>
        <p>Sign in with Google to manage your subdomains. Your login is verified by the server on every protected action.</p>
        <div className="challenge-card"><TurnstileWidget action="login" onToken={setChallenge} resetKey={resetKey} /></div>
        <button className="button button-google" onClick={login} disabled={loading || !challenge || !firebaseConfigured}>
          {loading ? <span className="spinner" /> : <GoogleMark />}{loading ? 'Signing in…' : 'Continue with Google'}
        </button>
        {!firebaseConfigured && <div className="setup-note"><AlertCircle size={16} /><span>{firebaseConfigHint()}</span></div>}
        {error && <div className="inline-error"><AlertCircle size={16} />{error}</div>}
        <p className="auth-legal">By continuing, you agree to our <span className="inline-link" onClick={() => { onClose(); window.history.pushState({}, '', '/terms'); window.dispatchEvent(new PopStateEvent('popstate')); }}>Terms of Use</span>.</p>
      </div>
    </Modal>
  );
}

function GoogleMark() {
  return <svg className="google-mark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.27 5.47-4.75 7.16l7.73 6c4.51-4.16 7.06-10.28 7.06-17.63z"/><path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a23.97 23.97 0 0 0 0 21.56l7.98-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.82l-7.73-6c-2.15 1.45-4.9 2.3-8.18 2.3-6.26 0-11.57-4.22-13.46-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>;
}

function HomePage({ config, user, navigate, notify, openLogin }: {
  config: SiteConfig; user: User | null; navigate: Navigate; notify: (text: string, kind?: ToastState['kind']) => void; openLogin: () => void;
}) {
  const [name, setName] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [result, setResult] = useState<{ name: string; domain: string; available: boolean } | null>(null);
  const [faqOpen, setFaqOpen] = useState<number | null>(0);

  const search = async (event: FormEvent) => {
    event.preventDefault(); setSearchError(''); setResult(null);
    if (!/^[a-z0-9-]{3,30}$/i.test(name.trim()) || name.trim().startsWith('-') || name.trim().endsWith('-')) {
      setSearchError('3–30 letters, numbers, or hyphens. No hyphen at the start or end.'); return;
    }
    if (!challenge) { setSearchError('Complete the security check before searching.'); return; }
    setSearching(true);
    try {
      const response = await apiFetch<{ name: string; domain: string; available: boolean }>('/api/search', { method: 'POST', body: { name }, turnstileToken: challenge });
      setResult(response); setChallenge(null); setResetKey((value) => value + 1);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Search failed. Try again.';
      setSearchError(message);
      notify(message, 'error');
      setChallenge(null); setResetKey((value) => value + 1);
    } finally { setSearching(false); }
  };

  const faqs = [
    ['Is the subdomain free?', `The name is easy to claim, and there is a small ${money(config.pricePaise)} charge for ${config.validityDays} days of ownership. The price can change only from the protected admin panel.`],
    ['Where is my website hosted?', 'You choose your own hosting—Vercel, Netlify, Hostinger, InfinityFree or another provider. Free Lelo manages only your subdomain and its DNS records.'],
    ['How do I connect it?', 'Add your subdomain in your hosting dashboard, copy the exact A, CNAME or TXT value they show, and paste it in Manage DNS. Keep DNS proxy off for SSL verification.'],
    ['How long do DNS changes take?', 'Usually a few minutes, but DNS changes can take a few hours to reach every network. Your hosting provider may take additional time to issue SSL.'],
    ['What happens when it expires?', 'You will see an in-dashboard renewal reminder before expiry. There is a seven-day grace period; after that, DNS records are removed automatically.'],
  ];

  return (
    <>
      {config.announcementText && <div className="announcement-strip">{config.announcementImageUrl && <img src={config.announcementImageUrl} alt="" draggable={false} />}{config.announcementText}</div>}
      <section className="hero-section">
        <div className="hero-grid">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" />YOUR LITTLE CORNER OF THE INTERNET</div>
            <h1>Your subdomain.<br /><span>Your space.</span></h1>
            <p className="hero-description">Choose a name, connect it to your hosting, and bring your website live on <strong>{config.rootDomain}</strong>.</p>
            <form className="search-card card-3d" onSubmit={search}>
              <label htmlFor="domain-search">Find your name</label>
              <div className="search-input-row"><span className="search-symbol">⌕</span><input id="domain-search" autoComplete="off" maxLength={30} value={name} onChange={(event) => { setName(event.target.value); setResult(null); setSearchError(''); }} placeholder="yourname" /><span className="domain-suffix">.{config.rootDomain}</span></div>
              <p className="input-hint">3–30 characters · letters, numbers, hyphen</p>
              <div className="challenge-row"><TurnstileWidget action="search" onToken={setChallenge} resetKey={resetKey} /></div>
              <button className="button button-primary search-button" type="submit" disabled={searching || !challenge}>{searching ? <><span className="spinner" />Checking name…</> : <>Check availability <ArrowRight size={17} /></>}</button>
              {searchError && <div className="inline-error"><AlertCircle size={15} />{searchError}</div>}
              {result && <div className={`search-result ${result.available ? 'result-available' : 'result-taken'}`}>
                <span className="result-icon">{result.available ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}</span>
                <div><strong>{result.available ? `${result.domain} is available!` : `${result.domain} is taken`}</strong><small>{result.available ? `${money(config.pricePaise)} · ${config.validityDays} days · connect your own hosting` : 'Try another name.'}</small></div>
                {result.available && <button className="button button-small button-dark" type="button" onClick={() => navigate(`/checkout/${result.name}`)}>Get it <ArrowRight size={15} /></button>}
              </div>}
            </form>
            <div className="hero-trust"><span><Check size={14} />You bring the hosting</span><span><Check size={14} />Simple one-time checkout</span><span><Check size={14} />DNS stays in your control</span></div>
          </div>
          <div className="hero-art" aria-label="A preview of a subdomain dashboard">
            <div className="art-glow" />
            <div className="orbit orbit-one" /><div className="orbit orbit-two" />
            <div className="float-chip chip-left"><span className="chip-icon purple-chip"><Globe2 size={17} /></span><span><b>yourname.lf1.in</b><small>Ready to connect</small></span><BadgeCheck className="chip-check" size={17} /></div>
            <div className="browser-card card-3d">
              <div className="browser-top"><div className="browser-dots"><i /><i /><i /></div><div className="browser-address"><LockKeyhole size={11} /> yourname.lf1.in</div><div className="browser-menu">•••</div></div>
              <div className="browser-content"><div className="browser-logo">f.</div><div className="browser-tag">MY SITE · MY RULES</div><h3>Make it<br /><span>yours.</span></h3><div className="browser-line" /><div className="browser-squares"><i /><i /><i /><i /></div><span className="browser-footer">HOSTED YOUR WAY ↗</span></div>
            </div>
            <div className="float-chip chip-right"><span className="chip-icon green-chip"><Zap size={17} /></span><span><b>₹{(config.pricePaise / 100).toFixed(0)} / year</b><small>Easy on your pocket</small></span></div>
            <div className="art-sticker"><Sparkles size={17} /><span>small name,<br /><b>big energy</b></span></div>
          </div>
        </div>
        <div className="hero-bottom"><div className="micro-stat"><strong>3 steps</strong><span>from name to live</span></div><div className="micro-divider" /><div className="micro-stat"><strong>4 guides</strong><span>in plain English</span></div><div className="micro-divider" /><div className="micro-stat"><strong>DNS-only</strong><span>you choose the host</span></div></div>
      </section>

      <section className="section how-section">
        <div className="section-heading"><div className="eyebrow"><span className="eyebrow-dot" />SIMPLE BY DESIGN</div><h2>Three steps. <span>That’s it.</span></h2><p>Getting a subdomain is simple. You choose your hosting provider.</p></div>
        <div className="steps-grid">
          {[
            { n: '01', icon: <SearchIcon />, title: 'Pick your name', text: 'Search for a name and choose the one that best suits your project.' },
            { n: '02', icon: <CreditCard size={22} />, title: 'Pay securely', text: `Sign in with Google and complete a secure ₹${(config.pricePaise / 100).toFixed(0)} payment.` },
            { n: '03', icon: <Cloud size={22} />, title: 'Point it to your host', text: 'Add A, CNAME, or TXT details—or set your DNS provider’s nameservers.' },
          ].map((step) => <article className="step-card card-3d" key={step.n}><span className="step-number">{step.n}</span><div className="step-icon">{step.icon}</div><h3>{step.title}</h3><p>{step.text}</p></article>)}
        </div>
      </section>

      <section className="section control-section">
        <div className="control-visual card-3d"><div className="control-visual-top"><span className="control-pill"><span />DNS CONTROL</span><span className="mini-domain">yourname.{config.rootDomain}</span></div><div className="dns-row"><span className="dns-type">A</span><span className="dns-host">@</span><span className="dns-dots" /><span className="dns-value">203.0.113.42</span><CheckCircle2 size={18} /></div><div className="dns-row"><span className="dns-type cname-type">CNAME</span><span className="dns-host">www</span><span className="dns-dots" /><span className="dns-value">cname.host.app</span><CheckCircle2 size={18} /></div><div className="dns-row"><span className="dns-type txt-type">TXT</span><span className="dns-host">_verify</span><span className="dns-dots" /><span className="dns-value">site-verification…</span><CheckCircle2 size={18} /></div><div className="dns-help"><ShieldCheck size={16} /><span>Proxy off · DNS-only · your hosting stays yours</span></div></div>
        <div className="control-copy"><div className="eyebrow"><span className="eyebrow-dot" />YOU CALL THE SHOTS</div><h2>One subdomain.<br /><span>Your choice of hosting.</span></h2><p>Vercel? Netlify? Hostinger? InfinityFree? Use the provider of your choice. We only provide the DNS bridge—content, hosting, and deployment remain under your control.</p><div className="provider-pills"><span>▲ Vercel</span><span>◒ Netlify</span><span>H Hostinger</span><span>∞ InfinityFree</span></div><button className="text-action" onClick={() => navigate('/guides')}>See setup guides <ArrowRight size={17} /></button></div>
      </section>

      <section className="section value-section">
        <div className="section-heading"><div className="eyebrow"><span className="eyebrow-dot" />MADE FOR YOUR NEXT IDEA</div><h2>Small price. <span>Big possibilities.</span></h2><p>Portfolio, college project, landing page, or experiment—start with a name.</p></div>
        <div className="value-grid"><div className="value-card card-3d"><div className="value-icon violet"><Globe2 size={21} /></div><h3>Looks like yours</h3><p>A clean subdomain that’s easy to share, remember, and put on your next project.</p></div><div className="value-card card-3d"><div className="value-icon mint"><Layers3 size={21} /></div><h3>Beginner-friendly DNS</h3><p>Simple helpers explain what to copy from your hosting provider and where it goes.</p></div><div className="value-card card-3d"><div className="value-icon peach"><ShieldCheck size={21} /></div><h3>Yours to manage</h3><p>See expiry, renew when you need to, and manage only the records under your subdomain.</p></div></div>
      </section>

      <section className="section faq-section" id="faq">
        <div className="faq-intro"><div className="eyebrow"><span className="eyebrow-dot" />GOOD QUESTION</div><h2>Quick answers,<br /><span>no jargon.</span></h2><p>Still unsure? Our guides and dashboard include helpful explanations.</p><button className="text-action" onClick={() => navigate('/guides')}>Open all guides <ArrowRight size={17} /></button></div>
        <div className="faq-list">{faqs.map(([question, answer], index) => <div className={`faq-item ${faqOpen === index ? 'faq-active' : ''}`} key={question}><button className="faq-question" onClick={() => setFaqOpen(faqOpen === index ? null : index)}><span>{question}</span><ChevronDown size={19} /></button>{faqOpen === index && <p className="faq-answer">{answer}</p>}</div>)}</div>
      </section>
      <section className="cta-band"><div className="cta-orb" /><div><span className="eyebrow light-eyebrow"><span className="eyebrow-dot" />YOUR IDEA IS ALREADY WAITING</span><h2>Ready to claim your name?</h2><p>Search to see if your perfect subdomain is still available.</p></div><button className="button button-white" onClick={() => { window.scrollTo({ top: 0, behavior: 'smooth' }); document.getElementById('domain-search')?.focus(); }}>Find a name <ArrowRight size={17} /></button></section>
    </>
  );
}

function SearchIcon() { return <span className="search-icon-draw"><span /><i /></span>; }

function CheckoutPage({ name, config, user, sessionReady, openLogin, notify, navigate }: {
  name: string; config: SiteConfig; user: User | null; sessionReady: boolean; openLogin: () => void;
  notify: (text: string, kind?: ToastState['kind']) => void; navigate: Navigate;
}) {
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const normalized = name.toLowerCase();

  const pay = async () => {
    if (!user || !sessionReady) { openLogin(); return; }
    if (!challenge) { setError('Complete the security check first.'); return; }
    setLoading(true); setError('');
    try {
      const result = await apiFetch<{ paymentUrl: string }>('/api/checkout', { method: 'POST', user, body: { name: normalized }, turnstileToken: challenge });
      window.location.assign(result.paymentUrl);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not start checkout.';
      setError(message); notify(message, 'error'); setChallenge(null); setResetKey((value) => value + 1);
    } finally { setLoading(false); }
  };

  return <main className="inner-page checkout-page"><button className="back-link" onClick={() => navigate('/')}><ArrowRight className="back-arrow" size={16} />Back to search</button><div className="checkout-layout"><div className="checkout-copy"><span className="eyebrow"><span className="eyebrow-dot" />ONE NAME, ALL YOURS</span><h1>Make <span>it yours.</span></h1><p>One-time checkout, then connect it from your hosting dashboard. Your hosting account and website are separate from Free Lelo.</p><div className="checkout-benefits"><span><CheckCircle2 size={17} />{config.validityDays} days of subdomain ownership</span><span><CheckCircle2 size={17} />A, CNAME, TXT or your nameservers</span><span><CheckCircle2 size={17} />DNS-only records for provider SSL</span></div><div className="checkout-privacy"><LockKeyhole size={16} /><span>Google sign-in is verified server-side. Payment is confirmed directly with ZapUPI before activation.</span></div></div><div className="checkout-card card-3d"><div className="checkout-card-top"><span className="plan-badge"><Sparkles size={14} />YOUR SUBDOMAIN</span><span className="secured-pill"><ShieldCheck size={14} />SECURE</span></div><div className="checkout-domain"><span>{normalized}</span><b>.{config.rootDomain}</b></div><div className="checkout-divider" /><div className="price-row"><span>Subdomain · {config.validityDays} days</span><strong>{money(config.pricePaise)}</strong></div><div className="price-row tax-row"><span>One-time checkout</span><strong>INR</strong></div><div className="checkout-total"><span>Total today</span><strong>{money(config.pricePaise)}</strong></div>{user && sessionReady ? <><div className="checkout-account"><span className="account-avatar">{user.photoURL ? <img src={user.photoURL} alt="" draggable={false} /> : (user.displayName || user.email || 'U').slice(0, 1)}</span><span><b>Signed in as</b><small>{user.email}</small></span><CheckCircle2 size={17} /></div><div className="challenge-card checkout-challenge"><TurnstileWidget action="payment" onToken={setChallenge} resetKey={resetKey} /></div><button className="button button-primary pay-button" onClick={pay} disabled={loading || !challenge}>{loading ? <><span className="spinner" />Creating secure payment…</> : <>Continue to payment <ArrowRight size={17} /></>}</button></> : <button className="button button-primary pay-button" onClick={openLogin}><GoogleMark />Sign in with Google to continue <ArrowRight size={16} /></button>}{!sessionReady && user && <p className="small-note">Finishing secure sign-in…</p>}{error && <div className="inline-error"><AlertCircle size={15} />{error}</div>}<p className="checkout-fineprint">You’ll continue to ZapUPI in this tab. Your subdomain activates only after the server verifies payment.</p></div></div></main>;
}

function PaymentResultPage({ user, query, notify, navigate }: { user: User | null; query: string; notify: (text: string, kind?: ToastState['kind']) => void; navigate: Navigate }) {
  const params = useMemo(() => new URLSearchParams(query), [query]);
  const paymentParam = params.get('payment') || 'pending';
  const orderId = params.get('order_id') || '';
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [status, setStatus] = useState<'idle' | 'loading' | 'paid' | 'pending' | 'failed' | 'review' | 'error'>('idle');
  const [error, setError] = useState('');
  const verify = async () => {
    if (!user) { setError('Sign in with the same Google account to check this payment.'); return; }
    if (!challenge) { setError('Complete the security check first.'); return; }
    setStatus('loading'); setError('');
    try {
      const result = await apiFetch<{ status: string }>(`/api/payments/${encodeURIComponent(orderId)}/verify`, { method: 'POST', user, body: {}, turnstileToken: challenge });
      if (result.status === 'paid') { setStatus('paid'); notify('Payment verified. Your subdomain is active.'); }
      else if (result.status === 'review') setStatus('review');
      else if (result.status === 'failed') setStatus('failed');
      else setStatus('pending');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not verify payment.';
      setError(message); setStatus('error'); notify(message, 'error');
    } finally { setChallenge(null); setResetKey((value) => value + 1); }
  };
  const displayStatus = status === 'paid' ? 'Payment confirmed' : status === 'failed' || paymentParam === 'failed' ? 'Payment not completed' : status === 'review' ? 'Payment needs a quick review' : status === 'pending' || paymentParam === 'timeout' ? 'Still waiting for confirmation' : 'Check your payment';
  const bodyCopy = status === 'paid' ? 'ZapUPI confirmed your payment directly with our server. Your subdomain is ready in the dashboard.' : status === 'review' ? 'We could not safely match this payment to the expected amount or environment. It was not activated; contact support with your order ID.' : status === 'failed' || paymentParam === 'failed' ? 'No worries—your name was not activated. You can try again from checkout.' : 'A redirect from a payment page is not proof of payment. Verify the order securely with ZapUPI to activate your subdomain.';
  return <main className="inner-page payment-result-page"><div className={`payment-result-card card-3d ${status === 'paid' ? 'payment-success' : ''}`}><div className="payment-result-icon">{status === 'paid' ? <CheckCircle2 size={30} /> : status === 'failed' || paymentParam === 'failed' ? <AlertCircle size={28} /> : <CreditCard size={27} />}</div><span className="eyebrow"><span className="eyebrow-dot" />PAYMENT STATUS</span><h1>{displayStatus}</h1><p>{bodyCopy}</p>{orderId && <div className="order-id-row"><span>Order ID</span><code>{orderId}</code><CopyButton value={orderId} /></div>}{status !== 'paid' && status !== 'failed' && <><div className="challenge-card payment-challenge"><TurnstileWidget action="payment" onToken={setChallenge} resetKey={resetKey} /></div><button className="button button-primary" onClick={verify} disabled={status === 'loading' || !challenge || !orderId || !user}>{status === 'loading' ? <><span className="spinner" />Checking with ZapUPI…</> : <>Verify payment securely <ArrowRight size={16} /></>}</button></>}{error && <div className="inline-error"><AlertCircle size={15} />{error}</div>}{!user && <p className="small-note">Sign in with the same Google account you used at checkout before checking.</p>}<button className="text-action result-dashboard" onClick={() => navigate('/dashboard')}>Go to dashboard <ArrowRight size={16} /></button></div></main>;
}

function CopyButton({ value, compact = false }: { value: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const doCopy = async () => { const okay = await copyText(value); setCopied(okay); window.setTimeout(() => setCopied(false), 1400); };
  return <button className={`copy-button ${compact ? 'copy-compact' : ''} ${copied ? 'copied' : ''}`} onClick={doCopy} aria-label={`Copy ${value}`} title={copied ? 'Copied' : 'Copy'}>{copied ? <Check size={14} /> : <Copy size={14} />}<span>{copied ? 'Copied' : 'Copy'}</span></button>;
}

function DashboardPage({ user, sessionReady, openLogin, notify, navigate, config }: {
  user: User | null; sessionReady: boolean; openLogin: () => void; notify: (text: string, kind?: ToastState['kind']) => void; navigate: Navigate; config: SiteConfig;
}) {
  const [domains, setDomains] = useState<Subdomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [paymentChallenge, setPaymentChallenge] = useState<string | null>(null);
  const [dnsChallenge, setDnsChallenge] = useState<string | null>(null);
  const [paymentReset, setPaymentReset] = useState(0);
  const [dnsReset, setDnsReset] = useState(0);
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    if (!user || !sessionReady) { setLoading(false); return; }
    setLoading(true); setError('');
    try { const result = await apiFetch<{ subdomains: Subdomain[] }>('/api/subdomains', { user }); setDomains(result.subdomains || []); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load your subdomains.'); }
    finally { setLoading(false); }
  }, [user, sessionReady]);
  useEffect(() => { void load(); }, [load]);

  const renew = async (domain: Subdomain) => {
    if (!user || !paymentChallenge) { if (!user) openLogin(); else notify('Complete the payment security check first.', 'info'); return; }
    setBusyId(domain.id);
    try {
      const result = await apiFetch<{ paymentUrl: string }>(`/api/subdomains/${encodeURIComponent(domain.id)}/renew`, { method: 'POST', user, body: {}, turnstileToken: paymentChallenge });
      window.location.assign(result.paymentUrl);
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Could not start renewal.', 'error'); }
    finally { setBusyId(''); setPaymentChallenge(null); setPaymentReset((value) => value + 1); }
  };

  const remove = async (domain: Subdomain) => {
    if (!window.confirm(`Delete ${domain.name}.${config.rootDomain}? This removes its DNS records and cannot be undone.`)) return;
    if (!user || !dnsChallenge) { notify('Complete the DNS security check first.', 'info'); return; }
    setBusyId(domain.id);
    try {
      await apiFetch(`/api/subdomains/${encodeURIComponent(domain.id)}/delete`, { method: 'POST', user, body: { confirmName: domain.name }, turnstileToken: dnsChallenge });
      notify(`${domain.name}.${config.rootDomain} was deleted.`); await load();
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Could not delete the subdomain.', 'error'); }
    finally { setBusyId(''); setDnsChallenge(null); setDnsReset((value) => value + 1); }
  };

  if (!user) return <LoginPrompt title="Your domains, in one place." body="Sign in with Google to see your subdomains, renewal dates and DNS settings." onLogin={openLogin} />;
  if (!sessionReady) return <LoginPrompt title="Finish secure sign-in." body="Your Google account is signed in. Complete the secure setup to open your dashboard." onLogin={openLogin} />;

  const soon = domains.filter((domain) => domain.status === 'active' && daysLeft(domain.expires_at) !== null && (daysLeft(domain.expires_at) as number) <= 7 && (daysLeft(domain.expires_at) as number) >= 0);
  return <main className="inner-page dashboard-page"><div className="page-heading-row"><div><span className="eyebrow"><span className="eyebrow-dot" />YOUR ACCOUNT</span><h1>Hey, <span>{(user.displayName || user.email?.split('@')[0] || 'there').split(' ')[0]}.</span></h1><p>Manage your subdomains and DNS from here.</p></div><button className="button button-primary" onClick={() => navigate('/')}><Plus size={17} />Get a subdomain</button></div>
    {soon.length > 0 && <div className="expiry-alert"><AlertCircle size={19} /><div><strong>Renewal reminder</strong><p>{soon.map((domain) => `${domain.name}.${config.rootDomain}`).join(', ')} {soon.length === 1 ? 'expires' : 'expire'} within 7 days. Renew to keep the name active.</p></div></div>}
    <div className="dashboard-stats"><div className="stat-card"><span>YOUR SUBDOMAINS</span><strong>{domains.length}</strong><small>including expired domains</small></div><div className="stat-card"><span>ACTIVE</span><strong>{domains.filter((domain) => domain.status === 'active').length}</strong><small>ready to connect</small></div><div className="stat-card"><span>DNS MODE</span><strong>{domains.some((domain) => domain.mode === 'nameservers') ? 'NS' : 'Records'}</strong><small>change per subdomain</small></div></div>
    <div className="table-section-title"><div><h2>Your subdomains</h2><span>Each domain can use DNS records or custom nameservers.</span></div><button className="refresh-button" onClick={() => void load()}><ArrowUpRight size={15} />Refresh</button></div>
    <div className="challenge-duo"><div className="challenge-card"><span className="challenge-label">Renewal check</span><TurnstileWidget action="payment" onToken={setPaymentChallenge} resetKey={paymentReset} /></div><div className="challenge-card"><span className="challenge-label">DNS / delete check</span><TurnstileWidget action="dns" onToken={setDnsChallenge} resetKey={dnsReset} /></div></div>
    {loading ? <LoadingState label="Loading your subdomains…" /> : error ? <ErrorState message={error} retry={() => void load()} /> : domains.length === 0 ? <div className="empty-state card-3d"><div className="empty-illustration"><Globe2 size={32} /></div><h3>It’s a clean slate.</h3><p>Search a name and make your first little corner of the web.</p><button className="button button-primary" onClick={() => navigate('/')}>Find your name <ArrowRight size={16} /></button></div> : <div className="domain-list">{domains.map((domain) => {
      const remaining = daysLeft(domain.expires_at);
      return <article className="domain-card card-3d" key={domain.id}><div className="domain-card-main"><div className="domain-symbol"><Globe2 size={21} /></div><div className="domain-detail"><div className="domain-name-line"><h3>{domain.name}.{config.rootDomain}</h3><CopyButton compact value={`${domain.name}.${config.rootDomain}`} /></div><div className="domain-meta"><span className={`status-pill status-${domain.status}`}>{titleCase(domain.status.replace('_', ' '))}</span><span className="mode-pill">{domain.mode === 'nameservers' ? 'Nameservers' : domain.mode === 'records' ? 'DNS records' : 'Not configured'}</span><span className="expiry-text">{domain.expires_at ? `Expires ${formatDate(domain.expires_at)}` : 'Payment pending'}</span></div>{remaining !== null && domain.status === 'active' && remaining <= 7 && <span className="days-left">{remaining === 0 ? 'Expires today' : `${remaining} day${remaining === 1 ? '' : 's'} left`}</span>}</div><div className="domain-actions"><button className="button button-outline" onClick={() => navigate(`/manage/${domain.id}`)} disabled={domain.status !== 'active'}><Layers3 size={15} />Manage DNS</button>{domain.status === 'active' || domain.status === 'expired' ? <button className="button button-soft" onClick={() => void renew(domain)} disabled={busyId === domain.id || !paymentChallenge}>{busyId === domain.id ? <span className="spinner" /> : <CreditCard size={15} />}Renew</button> : null}<button className="icon-button danger-icon" aria-label={`Delete ${domain.name}`} onClick={() => void remove(domain)} disabled={busyId === domain.id || !dnsChallenge}><Trash2 size={17} /></button></div></div></article>;
    })}</div>}
    <div className="dashboard-footnote"><ShieldCheck size={16} /><span>DNS changes can take a few minutes to a few hours to propagate. Records are kept DNS-only for external SSL checks.</span></div>
  </main>;
}

function LoginPrompt({ title, body, onLogin }: { title: string; body: string; onLogin: () => void }) {
  return <main className="inner-page login-prompt-page"><div className="login-prompt card-3d"><div className="prompt-icon"><LockKeyhole size={26} /></div><span className="eyebrow"><span className="eyebrow-dot" />YOUR FREE LELO ACCOUNT</span><h1>{title}</h1><p>{body}</p><button className="button button-primary" onClick={onLogin}><GoogleMark />Continue with Google</button></div></main>;
}

function LoadingState({ label }: { label: string }) {
  return <div className="loading-state"><span className="spinner spinner-large" /><span>{label}</span></div>;
}
function ErrorState({ message, retry }: { message: string; retry: () => void }) {
  return <div className="error-state"><AlertCircle size={18} /><span>{message}</span><button className="text-action" onClick={retry}>Try again <ArrowRight size={15} /></button></div>;
}

function ManageDnsPage({ id, user, sessionReady, openLogin, notify, navigate, config }: {
  id: string; user: User | null; sessionReady: boolean; openLogin: () => void; notify: (text: string, kind?: ToastState['kind']) => void; navigate: Navigate; config: SiteConfig;
}) {
  const [domain, setDomain] = useState<Subdomain | null>(null);
  const [records, setRecords] = useState<DnsRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'records' | 'nameservers'>('records');
  const [recordType, setRecordType] = useState<'A' | 'CNAME' | 'TXT'>('A');
  const [host, setHost] = useState('@');
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState<DnsRecord | null>(null);
  const [nameservers, setNameservers] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!user || !sessionReady) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const result = await apiFetch<{ domain: Subdomain; records: DnsRecord[] }>(`/api/subdomains/${encodeURIComponent(id)}/dns`, { user });
      setDomain(result.domain); setRecords(result.records || []);
      if (result.domain.mode === 'nameservers') setTab('nameservers');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load DNS settings.'); }
    finally { setLoading(false); }
  }, [id, user, sessionReady]);
  useEffect(() => { void load(); }, [load]);

  const resetChallenge = () => { setChallenge(null); setResetKey((key) => key + 1); };
  const saveRecord = async (event: FormEvent) => {
    event.preventDefault();
    if (!domain || !user || !challenge) { notify('Complete the DNS security check first.', 'info'); return; }
    setBusy(true);
    try {
      const path = `/api/subdomains/${encodeURIComponent(id)}/dns${editing ? `/${encodeURIComponent(editing.id)}` : ''}`;
      await apiFetch(path, { method: editing ? 'PUT' : 'POST', user, body: { type: recordType, host, value }, turnstileToken: challenge });
      notify(editing ? 'DNS record updated.' : 'DNS record added.'); setEditing(null); setHost('@'); setValue(''); await load();
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Could not save the DNS record.', 'error'); }
    finally { setBusy(false); resetChallenge(); }
  };
  const deleteRecord = async (record: DnsRecord) => {
    if (!window.confirm(`Delete ${record.type} record for ${record.host}?`)) return;
    if (!user || !challenge) { notify('Complete the DNS security check first.', 'info'); return; }
    setBusy(true);
    try {
      await apiFetch(`/api/subdomains/${encodeURIComponent(id)}/dns/${encodeURIComponent(record.id)}`, { method: 'DELETE', user, turnstileToken: challenge });
      notify('DNS record deleted.'); await load();
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Could not delete the record.', 'error'); }
    finally { setBusy(false); resetChallenge(); }
  };
  const chooseMode = async (mode: 'records' | 'nameservers') => {
    if (!domain || !user || !challenge) { notify('Complete the DNS security check first.', 'info'); return; }
    const currentlyDifferent = domain.mode && domain.mode !== mode;
    if (currentlyDifferent && !window.confirm(`Switching to ${mode === 'records' ? 'Records' : 'Nameserver'} mode deletes all current ${domain.mode === 'records' ? 'DNS records' : 'nameserver entries'} first. Continue?`)) return;
    const values = nameservers.split(/[\n,]/).map((entry) => entry.trim()).filter(Boolean);
    if (mode === 'nameservers' && values.length < 2) { notify('Enter 2–4 nameservers, one per line.', 'error'); return; }
    setBusy(true);
    try {
      const result = await apiFetch<{ records?: DnsRecord[] }>(`/api/subdomains/${encodeURIComponent(id)}/mode`, {
        method: 'POST', user, body: mode === 'nameservers' ? { mode, nameservers: values } : { mode }, turnstileToken: challenge,
      });
      setRecords(result.records || []); setTab(mode); await load(); notify(`Switched to ${mode === 'records' ? 'Records' : 'Nameserver'} mode.`);
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Could not switch DNS mode.', 'error'); }
    finally { setBusy(false); resetChallenge(); }
  };

  if (!user) return <LoginPrompt title="Manage your DNS." body="Sign in with the Google account that owns this subdomain." onLogin={openLogin} />;
  if (!sessionReady) return <LoginPrompt title="Finish secure sign-in." body="Complete sign-in to manage DNS records for your subdomain." onLogin={openLogin} />;
  if (loading) return <main className="inner-page"><LoadingState label="Loading DNS settings…" /></main>;
  if (error || !domain) return <main className="inner-page"><ErrorState message={error || 'Subdomain not found.'} retry={() => void load()} /></main>;
  const fullDomain = `${domain.name}.${config.rootDomain}`;
  const helpText = recordType === 'A' ? 'Copy the IPv4 address assigned to your Hostinger / InfinityFree account. Do not guess the IP.' : recordType === 'CNAME' ? 'Copy the exact CNAME target shown in your Vercel / Netlify dashboard.' : 'Paste the exact verification TXT string from your hosting provider. The host label is often _vercel or _acme.';
  const normalRecords = records.filter((record) => record.type !== 'NS');
  const nsRecords = records.filter((record) => record.type === 'NS');
  return <main className="inner-page manage-page"><button className="back-link" onClick={() => navigate('/dashboard')}><ArrowRight className="back-arrow" size={16} />Back to dashboard</button><div className="manage-heading"><div><span className="eyebrow"><span className="eyebrow-dot" />DNS WORKSPACE</span><h1>{domain.name}<span>.{config.rootDomain}</span></h1><p>Manage the DNS entries for your subdomain here.</p></div><CopyButton value={fullDomain} /></div>
    <div className="manage-status-row"><span className={`status-pill status-${domain.status}`}>{titleCase(domain.status.replace('_', ' '))}</span><span className="expiry-text">Expires {formatDate(domain.expires_at)}</span><span className="dns-only-tag"><ShieldCheck size={14} />Proxy off · DNS-only</span></div>
    {domain.status !== 'active' && <div className="expiry-alert"><AlertCircle size={18} /><div><strong>DNS editing is paused</strong><p>Renew or contact support to restore active management.</p></div></div>}
    <div className="challenge-card dns-main-challenge"><span className="challenge-label">Security check for DNS changes</span><TurnstileWidget action="dns" onToken={setChallenge} resetKey={resetKey} /></div>
    <section className="dns-workspace card-3d"><div className="dns-tabs"><button className={tab === 'records' ? 'active' : ''} onClick={() => setTab('records')}><Layers3 size={16} />Records <span className="tab-helper">Beginner</span></button><button className={tab === 'nameservers' ? 'active' : ''} onClick={() => setTab('nameservers')}><Globe2 size={16} />Nameservers <span className="tab-helper">Advanced</span></button></div>
      {tab === 'records' ? <div className="dns-tab-content"><div className="dns-tab-intro"><div><h2>Point your subdomain to hosting</h2><p>Copy the value from your hosting provider and paste it here. Records are limited to this subdomain only.</p></div><span className="mode-state">{domain.mode === 'nameservers' ? 'Nameserver mode active' : domain.mode === 'records' ? 'Records mode active' : 'Not configured'}</span></div>
        {domain.mode === 'nameservers' ? <div className="mode-warning"><AlertCircle size={17} /><span>Nameserver mode is active. To edit records, <button className="inline-action" onClick={() => void chooseMode('records')}>switch to Records mode</button> first. Current NS entries will be removed.</span></div> : <>
          <div className="provider-helper"><span className="helper-sparkle"><Sparkles size={15} /></span><div><strong>Where to find this value?</strong><p>{helpText}</p></div></div>
          <form className="record-form" onSubmit={saveRecord}><div className="record-form-top"><div className="field-group"><label>Record type</label><div className="select-wrap"><select value={recordType} onChange={(event) => setRecordType(event.target.value as 'A' | 'CNAME' | 'TXT')}><option value="A">A · IPv4 address</option><option value="CNAME">CNAME · Hostname</option><option value="TXT">TXT · Verification</option></select><ChevronDown size={16} /></div></div><div className="field-group"><label>Host label</label><div className="host-label-input"><input value={host} onChange={(event) => setHost(event.target.value)} placeholder="@" maxLength={120} /><span>{host === '@' ? fullDomain : `.${fullDomain}`}</span></div><small>Use @ for the subdomain itself, or e.g. _vercel.</small></div></div><div className="field-group"><label>Value from your hosting dashboard</label><input className="text-field" value={value} onChange={(event) => setValue(event.target.value)} maxLength={255} placeholder={recordType === 'A' ? '203.0.113.42' : recordType === 'CNAME' ? 'cname.provider.example' : 'verification-token'} /></div><div className="form-actions"><button className="button button-primary" type="submit" disabled={busy || !challenge || domain.status !== 'active'}>{busy ? <span className="spinner" /> : editing ? <Check size={16} /> : <Plus size={16} />}{editing ? 'Save changes' : 'Add DNS record'}</button>{editing && <button className="button button-quiet" type="button" onClick={() => { setEditing(null); setHost('@'); setValue(''); }}>Cancel edit</button>}<span className="form-limit">Up to 20 records · DNS-only</span></div></form>
          <div className="records-list-head"><h3>Your DNS records</h3><span>{normalRecords.length} record{normalRecords.length === 1 ? '' : 's'}</span></div>
          {normalRecords.length === 0 ? <div className="records-empty"><div className="empty-icon-small"><Cloud size={19} /></div><span>No records yet. Add the value your host gave you above.</span></div> : <div className="records-table">{normalRecords.map((record) => <div className="record-row" key={record.id}><span className={`record-type record-${record.type.toLowerCase()}`}>{record.type}</span><span className="record-host">{record.host === '@' ? '@' : record.host}</span><span className="record-value" title={record.value}>{record.value}</span><CopyButton compact value={record.value} /><button className="icon-button record-edit" aria-label="Edit record" onClick={() => { setEditing(record); setHost(record.host); setValue(record.value); setRecordType(record.type as 'A'|'CNAME'|'TXT'); window.scrollTo({ top: 550, behavior: 'smooth' }); }}><Clipboard size={16} /></button><button className="icon-button danger-icon" aria-label="Delete record" disabled={busy || !challenge} onClick={() => void deleteRecord(record)}><Trash2 size={16} /></button></div>)}</div>}
        </>}
      </div> : <div className="dns-tab-content"><div className="dns-tab-intro"><div><h2>Use your DNS provider’s nameservers</h2><p>Advanced setup: delegate only <strong>{fullDomain}</strong>. Do not enter the root domain’s nameservers.</p></div><span className="mode-state">{domain.mode === 'nameservers' ? 'Nameserver mode active' : 'Switching deletes old entries'}</span></div><div className="nameserver-warning"><Shield size={17} /><span>Switching mode removes all current A, CNAME, TXT or NS records first. Nameservers must be hostnames, not IP addresses, and cannot be Cloudflare’s own nameservers.</span></div><div className="field-group nameserver-field"><label>Enter 2 to 4 nameservers, one per line</label><textarea rows={4} value={nameservers} onChange={(event) => setNameservers(event.target.value)} placeholder={'ns1.yourdnsprovider.com\nns2.yourdnsprovider.com'} /><small>Example format only—use the exact nameservers shown by your DNS provider.</small></div><div className="form-actions"><button className="button button-primary" onClick={() => void chooseMode('nameservers')} disabled={busy || !challenge || domain.status !== 'active'}>{busy ? <span className="spinner" /> : <Globe2 size={16} />}Save nameservers & switch</button>{domain.mode === 'nameservers' && <button className="button button-outline" onClick={() => void chooseMode('records')} disabled={busy || !challenge}>Switch to Records mode</button>}</div>{nsRecords.length > 0 && <><div className="records-list-head"><h3>Current nameservers</h3><span>{nsRecords.length} / 4</span></div><div className="records-table">{nsRecords.map((record) => <div className="record-row ns-row" key={record.id}><span className="record-type record-ns">NS</span><span className="record-host">{fullDomain}</span><span className="record-value">{record.value}</span><CopyButton compact value={record.value} /></div>)}</div></>}</div>}
    </section><div className="propagation-note"><Zap size={17} /><div><strong>DNS updates are not instant.</strong><span>Changes usually show up in minutes, but can take a few hours to reach every network. SSL issuance can take extra time.</span></div></div>
  </main>;
}

const GUIDE_CONTENT: Record<string, { label: string; icon: string; intro: string; steps: string[]; tip: string }> = {
  vercel: { label: 'Vercel', icon: '▲', intro: 'After deploying your project on Vercel, add your Free Lelo subdomain in the project’s Domains section.', steps: ['Open the Vercel dashboard and select your project.', 'Go to Settings → Domains and add `yourname.lf1.in`.', 'Copy the exact DNS record Vercel shows. It is usually a CNAME, and Vercel may also show a TXT record for verification.', 'In Free Lelo, open Dashboard → Manage DNS and paste the same record type, host, and value. Keep proxy off / DNS-only.', 'Return to Vercel and click Verify. Wait briefly for the SSL status to become ready.'], tip: 'Vercel’s DNS values can vary by account and project. Always use the exact value shown in your dashboard—never copy example values.' },
  netlify: { label: 'Netlify', icon: '◒', intro: 'Add the custom domain to your Netlify site, then paste the CNAME or verification record provided by Netlify.', steps: ['Open your site in Netlify.', 'Go to Domain management / Domains → Add a domain and enter `yourname.lf1.in`.', 'Note the CNAME target or verification TXT record Netlify provides.', 'Open Manage DNS in Free Lelo. Add the host label (usually @ or the label provided by Netlify) and the exact value.', 'Check domain verification in Netlify. DNS-only mode is required for SSL validation.'], tip: 'Netlify’s instructions can vary by site and account. The value shown in your Netlify dashboard is the final source of truth.' },
  hostinger: { label: 'Hostinger', icon: 'H', intro: 'For Hostinger hosting, find the assigned IPv4 address in the hosting panel and use it in an A record.', steps: ['Open your website or hosting details in hPanel.', 'Find the assigned server IPv4 address in the hosting details or DNS instructions.', 'In Free Lelo, go to Manage DNS → Records, select A, set host to `@`, and enter that IPv4 address as the value.', 'If Hostinger requires a specific TXT verification record, add it separately as a TXT record.', 'Check the domain status and SSL in the Hostinger panel. Wait for DNS changes to propagate.'], tip: 'Do not copy an IP address from an online example. Use only the IP address shown in your own hosting account.' },
  infinityfree: { label: 'InfinityFree', icon: '∞', intro: 'Follow the DNS or IP information shown for your hosting account in the InfinityFree panel.', steps: ['Open your hosting account in the InfinityFree Client Area.', 'Check the assigned IP address or custom-domain instructions in the account or hosting details.', 'If the panel asks for an A record and IP address, choose A record in Free Lelo, set host to `@`, and add that assigned IPv4 address.', 'If the panel specifically asks for nameservers, paste only the 2–4 nameservers for that account in the Nameservers tab.', 'Verify the domain in the InfinityFree panel and wait for DNS propagation.'], tip: 'InfinityFree setup steps can differ between accounts. Follow the instructions shown in your panel, and do not guess an IP address or nameserver.' },
};

function GuidesPage({ config, navigate }: { config: SiteConfig; navigate: Navigate }) {
  const [provider, setProvider] = useState('vercel');
  const [screenshots, setScreenshots] = useState<GuideScreenshot[]>([]);
  const guide = GUIDE_CONTENT[provider];
  useEffect(() => { apiFetch<{ screenshots: GuideScreenshot[] }>('/api/guides/screenshots').then((result) => setScreenshots(result.screenshots || [])).catch(() => undefined); }, []);
  return <main className="inner-page guides-page"><div className="guides-hero"><span className="eyebrow"><span className="eyebrow-dot" />STEP-BY-STEP HOSTING GUIDES</span><h1>Connect it to<br /><span>your hosting.</span></h1><p>Clear, step-by-step instructions. Copy the value from your hosting dashboard and paste it here.</p></div><div className="guide-provider-tabs">{Object.entries(GUIDE_CONTENT).map(([key, item]) => <button key={key} className={provider === key ? 'active' : ''} onClick={() => setProvider(key)}><span className="provider-icon">{item.icon}</span>{item.label}</button>)}</div><section className="guide-panel card-3d"><div className="guide-panel-title"><div className="guide-provider-avatar">{guide.icon}</div><div><span className="eyebrow">HOSTING WALKTHROUGH</span><h2>How to connect {guide.label}</h2></div></div><p className="guide-intro">{guide.intro.replaceAll('yourname.lf1.in', `yourname.${config.rootDomain}`)}</p><div className="guide-steps">{guide.steps.map((step, index) => <div className="guide-step" key={step}><span className="guide-step-index">{String(index + 1).padStart(2, '0')}</span><p>{step.replaceAll('yourname.lf1.in', `yourname.${config.rootDomain}`)}</p></div>)}</div><div className="guide-tip"><Sparkles size={17} /><div><strong>Quick tip</strong><p>{guide.tip}</p></div></div>{screenshots.filter((shot) => shot.provider === provider).length > 0 && <div className="guide-screenshots"><h3>Screenshot guide</h3><div className="screenshot-grid">{screenshots.filter((shot) => shot.provider === provider).map((shot) => <figure key={shot.id}><img src={shot.image_url} alt={shot.label} draggable={false} /><figcaption>{shot.label}</figcaption></figure>)}</div></div>}</section><div className="guide-footnote"><ShieldCheck size={17} /><span>All records stay DNS-only for hosting verification. DNS updates can take a few minutes to a few hours.</span></div><div className="guide-bottom-cta"><div><strong>Need a subdomain first?</strong><span>Search for a name and set it up when you’re ready.</span></div><button className="button button-primary" onClick={() => navigate('/')}>Search a name <ArrowRight size={16} /></button></div></main>;
}

function ReportPage({ config, notify }: { config: SiteConfig; notify: (text: string, kind?: ToastState['kind']) => void }) {
  const [challenge, setChallenge] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('');
    if (!challenge) { setError('Complete the security check before submitting.'); return; }
    const form = new FormData(event.currentTarget);
    setLoading(true);
    try {
      await apiFetch('/api/report', { method: 'POST', body: form, turnstileToken: challenge });
      setDone(true); notify('Abuse report received. Thank you for helping keep the web safer.');
      setChallenge(null); setResetKey((value) => value + 1);
    } catch (cause) { const message = cause instanceof Error ? cause.message : 'Report could not be submitted.'; setError(message); notify(message, 'error'); setChallenge(null); setResetKey((value) => value + 1); }
    finally { setLoading(false); }
  };
  return <main className="inner-page report-page"><div className="report-intro"><span className="eyebrow"><span className="eyebrow-dot" />KEEP THE WEB SAFE</span><h1>Report a subdomain.<br /><span>We’ll take a look.</span></h1><p>Phishing, malware, spam or other illegal activity? Share the details. Reports are reviewed by an admin.</p><div className="report-safe-card"><ShieldCheck size={19} /><span>Your report goes to a protected review queue. Don’t include passwords, private keys, or unnecessary personal data.</span></div></div>{done ? <div className="report-form-card report-success card-3d"><div className="success-check"><CheckCircle2 size={27} /></div><h2>Report received.</h2><p>Thanks for helping keep {config.rootDomain} safer. Our team will review the report.</p><button className="button button-primary" onClick={() => { setDone(false); setError(''); }}>Send another report</button></div> : <form className="report-form-card card-3d" onSubmit={submit}><div className="form-card-heading"><span className="form-card-icon"><Shield size={19} /></span><div><h2>Abuse report</h2><p>Required fields are marked *</p></div></div><div className="field-group"><label>Subdomain URL *</label><input name="subdomain" className="text-field" required placeholder={`example.${config.rootDomain}`} maxLength={80} /></div><div className="field-group"><label>What’s the issue? *</label><div className="select-wrap"><select name="category" defaultValue="phishing"><option value="phishing">Phishing / impersonation</option><option value="malware">Malware / harmful downloads</option><option value="spam">Spam / abusive automation</option><option value="adult">Adult content</option><option value="illegal">Illegal content</option><option value="other">Other concern</option></select><ChevronDown size={16} /></div></div><div className="field-group"><label>What did you find? *</label><textarea name="description" required minLength={20} maxLength={3000} rows={5} placeholder="Tell us what happened, where you saw it, and any useful context. At least 20 characters." /></div><div className="field-group"><label>Contact email <span>(optional)</span></label><input name="email" type="email" className="text-field" placeholder="you@example.com" maxLength={254} /></div><div className="field-group"><label>Screenshot <span>(optional · max 5 MB)</span></label><input className="file-input" name="screenshot" type="file" accept="image/png,image/jpeg,image/webp,image/gif" /><small>Uploaded screenshots are stored with imgbb by the server; the API key is never sent to your browser.</small></div><div className="challenge-card"><TurnstileWidget action="report" onToken={setChallenge} resetKey={resetKey} /></div>{error && <div className="inline-error"><AlertCircle size={15} />{error}</div>}<button className="button button-primary report-submit" disabled={loading || !challenge}>{loading ? <><span className="spinner" />Submitting report…</> : <>Submit report <ArrowRight size={16} /></>}</button><p className="terms-small">Use this form for genuine reports. False or abusive reporting may be restricted.</p></form>}</main>;
}

function TermsPage({ config }: { config: SiteConfig }) {
  return <main className="inner-page terms-page"><span className="eyebrow"><span className="eyebrow-dot" />PLEASE USE IT RESPONSIBLY</span><h1>Terms of <span>use.</span></h1><p className="terms-lead">Free Lelo provides subdomains and DNS management for lawful websites. By claiming or using a subdomain on {config.rootDomain}, you agree to these rules.</p><div className="terms-list"><article><span>01</span><div><h2>Prohibited use</h2><p>No phishing, malware, spam, impersonation, adult content, illegal content, or activity that harms another person or service. Reports are reviewed and subdomains may be suspended or deleted.</p></div></article><article><span>02</span><div><h2>Hosting is yours</h2><p>Free Lelo provides the subdomain and DNS controls only. You choose, pay for, configure and maintain your own hosting provider and website.</p></div></article><article><span>03</span><div><h2>Payments and activation</h2><p>Subdomains are activated only after our server confirms the payment with ZapUPI. A payment redirect or browser message alone does not activate a domain. Payment refunds are reviewed by the admin; the admin panel records refund notes and does not issue a gateway refund automatically.</p></div></article><article><span>04</span><div><h2>Expiry and DNS</h2><p>Subdomains are valid for the period displayed at checkout. An in-dashboard reminder appears before expiry. A seven-day grace period follows expiry; DNS entries are removed automatically after that period unless the domain is renewed.</p></div></article><article><span>05</span><div><h2>DNS changes</h2><p>You may only edit DNS records for subdomains you own. A subdomain can use either Records mode or Nameserver mode, not both. Switching modes removes existing entries. DNS changes may take a few minutes to a few hours to propagate.</p></div></article><article><span>06</span><div><h2>Enforcement</h2><p>We may suspend or delete a subdomain, restrict an account, or remove DNS records to respond to abuse reports, legal obligations, payment issues, or security concerns.</p></div></article></div></main>;
}

function NotFoundPage({ navigate }: { navigate: Navigate }) {
  return <main className="inner-page not-found"><div className="not-found-art">404</div><h1>Looks like this page wandered off.</h1><p>Let’s get you back to the subdomain you were looking for.</p><button className="button button-primary" onClick={() => navigate('/')}>Back home <ArrowRight size={16} /></button></main>;
}

export default function App() {
  const { route, query, navigate } = useLocationState();
  const [config, setConfig] = useState<SiteConfig>(DEFAULT_CONFIG);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<AppUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [dark, setDark] = useState(() => localStorage.getItem('free-lelo-theme') === 'dark');

  const notify = useCallback((text: string, kind: ToastState['kind'] = 'success') => {
    setToast({ text, kind });
    window.setTimeout(() => setToast(null), 4800);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('free-lelo-theme', dark ? 'dark' : 'light');
  }, [dark]);

  // Dynamic SEO metadata for every client-side route.
  useEffect(() => {
    const siteOrig = 'https://lf1.in';
    const site = config.siteName || 'Free Lelo';
    const root = config.rootDomain || 'lf1.in';
    const partsForSeo = route.split('/').filter(Boolean);
    let title = `${site} — Free Subdomain on ${root} | Live in 3 Steps`;
    let description = `Claim your own subdomain on ${root}. Pick a name, connect it to Vercel, Netlify, Hostinger or InfinityFree, and go live in minutes with simple DNS controls.`;
    let robots = 'index, follow, max-image-preview:large, max-snippet:-1';
    if (route === '/guides') {
      title = `Hosting Setup Guides — Connect Your Subdomain | ${site}`;
      description = `Step-by-step guides for connecting your ${root} subdomain to Vercel, Netlify, Hostinger and InfinityFree with DNS-only records.`;
    } else if (route === '/report') {
      title = `Report Abuse — ${site}`;
      description = `Report phishing, malware, spam or other abuse on a ${root} subdomain. Every report is reviewed by our admin team.`;
      robots = 'index, follow';
    } else if (route === '/terms') {
      title = `Terms of Use — ${site}`;
      description = `Read the terms of use for ${site} subdomains on ${root}, including acceptable use, payments, expiry and DNS rules.`;
      robots = 'index, follow';
    } else if (route === '/dashboard') {
      title = `Dashboard — ${site}`;
      description = 'Manage your subdomains, renewals and DNS records.';
      robots = 'noindex, nofollow';
    } else if (route === '/admin') {
      title = `Admin Panel — ${site}`;
      description = 'Protected administration area.';
      robots = 'noindex, nofollow';
    } else if (partsForSeo[0] === 'checkout' && partsForSeo[1]) {
      title = `Checkout — ${partsForSeo[1]}.${root} | ${site}`;
      description = `Complete secure checkout for ${partsForSeo[1]}.${root} and activate your subdomain.`;
      robots = 'noindex, nofollow';
    } else if (partsForSeo[0] === 'manage' && partsForSeo[1]) {
      title = `Manage DNS — ${site}`;
      description = 'Add, edit and delete DNS records for your subdomain.';
      robots = 'noindex, nofollow';
    } else if (partsForSeo.length > 0) {
      title = `Page not found — ${site}`;
      description = 'The page you were looking for could not be found.';
      robots = 'noindex, follow';
    }
    if (new URLSearchParams(query).get('payment')) {
      title = `Payment Status — ${site}`;
      description = 'Verify your payment securely and activate your subdomain.';
      robots = 'noindex, nofollow';
    }
    const canonicalUrl = `${siteOrig}${route === '/' ? '/' : route}`;
    document.title = title;
    const setMeta = (selector: string, value: string) => {
      const element = document.head.querySelector<HTMLMetaElement>(selector);
      if (element) element.setAttribute('content', value);
    };
    setMeta('#meta-description', description);
    setMeta('meta[name="robots"]', robots);
    setMeta('#og-title', title);
    setMeta('#og-description', description);
    setMeta('#og-url', canonicalUrl);
    setMeta('#twitter-title', title);
    setMeta('#twitter-description', description);
    const canonical = document.getElementById('canonical-link');
    if (canonical) canonical.setAttribute('href', canonicalUrl);
  }, [route, query, config.siteName, config.rootDomain]);

  // Scroll progress bar + sticky header shadow.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - doc.clientHeight);
      const progress = Math.min(1, Math.max(0, doc.scrollTop / max));
      const bar = document.querySelector<HTMLElement>('.scroll-progress');
      if (bar) bar.style.transform = `scaleX(${progress})`;
      doc.classList.toggle('is-scrolled', doc.scrollTop > 8);
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [route, query]);

  // Reveal-on-scroll animations, including content loaded asynchronously.
  useEffect(() => {
    const stage = document.querySelector<HTMLElement>('.page-stage');
    if (!stage) return;
    const selector = [
      '.hero-copy', '.hero-art', '.section-heading', '.step-card', '.value-card', '.control-visual',
      '.control-copy > *', '.faq-intro', '.faq-list', '.cta-band > div', '.page-heading-row', '.stat-card',
      '.domain-card', '.empty-state', '.checkout-copy', '.checkout-card', '.payment-result-card',
      '.manage-heading', '.dns-workspace', '.propagation-note', '.guides-hero', '.guide-provider-tabs',
      '.guide-panel', '.guide-footnote', '.guide-bottom-cta', '.report-intro', '.report-form-card',
      '.report-success', '.terms-page > h1', '.terms-lead', '.terms-list article', '.not-found-art',
      '.not-found h1', '.not-found p', '.admin-page-head', '.admin-main', '.login-prompt',
      '.site-footer .footer-brand', '.site-footer .footer-links', '.footer-bottom',
    ].join(', ');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const observer = !reduceMotion && 'IntersectionObserver' in window
      ? new IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              observer?.unobserve(entry.target);
            }
          });
        }, { threshold: 0.08, rootMargin: '0px 0px -36px 0px' })
      : null;
    const seen = new WeakSet<Element>();
    const register = (element: Element) => {
      if (seen.has(element)) return;
      seen.add(element);
      const el = element as HTMLElement;
      el.classList.add('reveal');
      const parent = el.parentElement;
      const index = parent ? Array.from(parent.children).indexOf(el) : 0;
      el.style.setProperty('--reveal-delay', `${Math.min(Math.max(index, 0), 6) * 65}ms`);
      if (observer) observer.observe(el);
      else el.classList.add('is-visible');
    };
    stage.querySelectorAll(selector).forEach(register);
    const mutationObserver = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node.matches(selector)) register(node);
          node.querySelectorAll(selector).forEach(register);
        });
      });
    });
    mutationObserver.observe(stage, { childList: true, subtree: true });
    return () => {
      mutationObserver.disconnect();
      observer?.disconnect();
    };
  }, [route, query]);

  // Ripple effect for buttons and interactive controls.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target instanceof Element
        ? event.target.closest<HTMLElement>('.button, .icon-button, .nav-link, .text-action, .faq-question, .admin-nav-item, .guide-provider-tabs button')
        : null;
      if (!target || (target instanceof HTMLButtonElement && target.disabled)) return;
      const rect = target.getBoundingClientRect();
      const ink = document.createElement('span');
      ink.className = 'ripple-ink';
      const size = Math.max(rect.width, rect.height) * 1.8;
      ink.style.width = `${size}px`;
      ink.style.height = `${size}px`;
      ink.style.left = `${event.clientX - rect.left - size / 2}px`;
      ink.style.top = `${event.clientY - rect.top - size / 2}px`;
      target.appendChild(ink);
      window.setTimeout(() => ink.remove(), 650);
    };
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  useEffect(() => {
    const protectImages = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('img')) event.preventDefault();
    };
    document.addEventListener('contextmenu', protectImages);
    document.addEventListener('dragstart', protectImages);
    return () => {
      document.removeEventListener('contextmenu', protectImages);
      document.removeEventListener('dragstart', protectImages);
    };
  }, []);

  useEffect(() => {
    apiFetch<SiteConfig>('/api/public/config').then((value) => setConfig((current) => ({ ...current, ...value }))).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!auth) { setAuthLoading(false); return; }
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthLoading(false);
      if (!user) { setProfile(null); setSessionReady(false); return; }
      try {
        const result = await apiFetch<{ user: AppUser }>('/api/me', { user });
        setProfile(result.user); setSessionReady(true);
      } catch {
        setProfile(null); setSessionReady(false);
      }
    });
    return unsubscribe;
  }, []);

  const onLoginSuccess = (user: User) => {
    setFirebaseUser(user); setSessionReady(true); setLoginOpen(false);
    apiFetch<{ user: AppUser }>('/api/me', { user }).then((result) => setProfile(result.user)).catch(() => undefined);
    notify(`Signed in as ${user.email || 'your Google account'}.`);
  };

  const logout = async () => {
    if (auth) await signOut(auth);
    setProfile(null); setSessionReady(false); notify('You’ve signed out.');
  };

  const parts = route.split('/').filter(Boolean);
  let page: ReactNode;
  const paymentParam = new URLSearchParams(query).get('payment');
  if (paymentParam) {
    page = <PaymentResultPage user={firebaseUser} query={query} notify={notify} navigate={navigate} />;
  } else if (route === '/') {
    page = <HomePage config={config} user={firebaseUser} navigate={navigate} notify={notify} openLogin={() => setLoginOpen(true)} />;
  } else if (route === '/guides') {
    page = <GuidesPage config={config} navigate={navigate} />;
  } else if (route === '/report') {
    page = <ReportPage config={config} notify={notify} />;
  } else if (route === '/terms') {
    page = <TermsPage config={config} />;
  } else if (route === '/dashboard') {
    page = <DashboardPage user={firebaseUser} sessionReady={sessionReady} openLogin={() => setLoginOpen(true)} notify={notify} navigate={navigate} config={config} />;
  } else if (parts[0] === 'checkout' && parts[1]) {
    page = <CheckoutPage name={decodeURIComponent(parts[1])} config={config} user={firebaseUser} sessionReady={sessionReady} openLogin={() => setLoginOpen(true)} notify={notify} navigate={navigate} />;
  } else if (parts[0] === 'manage' && parts[1]) {
    page = <ManageDnsPage id={decodeURIComponent(parts[1])} user={firebaseUser} sessionReady={sessionReady} openLogin={() => setLoginOpen(true)} notify={notify} navigate={navigate} config={config} />;
  } else if (route === '/admin') {
    page = <AdminPanel user={firebaseUser} profile={profile} sessionReady={sessionReady} openLogin={() => setLoginOpen(true)} notify={notify} config={config} />;
  } else {
    page = <NotFoundPage navigate={navigate} />;
  }

  return <div className="app-shell"><div className="scroll-progress" aria-hidden="true" /><a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); const content = document.getElementById('main-content'); content?.focus(); content?.scrollIntoView({ behavior: 'smooth' }); }}>Skip to content</a><Header config={config} user={firebaseUser} profile={profile} onLogin={() => setLoginOpen(true)} onLogout={() => void logout()} navigate={navigate} dark={dark} toggleTheme={() => setDark((value) => !value)} /><div className="page-content" id="main-content" tabIndex={-1}><div className="page-stage" key={`${route}${query}`}>{page}</div></div><Footer config={config} navigate={navigate} /><AuthModal open={loginOpen} onClose={() => setLoginOpen(false)} onSuccess={onLoginSuccess} /><Toast toast={toast} dismiss={() => setToast(null)} />{authLoading && <div className="auth-loading-scrim"><span className="spinner" /></div>}</div>;
}
