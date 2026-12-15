# Free Lelo

A single Cloudflare Worker project for the **Free Lelo** subdomain service. The React/TypeScript frontend is served as Worker static assets; the same TypeScript Worker handles D1, Firebase token verification, Turnstile, Cloudflare DNS, ZapUPI, imgbb uploads, admin APIs, and the daily expiry job.

**Production is deliberately fail-closed until you add your own credentials.** The source contains no Firebase, Cloudflare, ZapUPI, imgbb, or Turnstile production secrets.

## What is included

- Responsive purple/light + dark UI: home/search, checkout, dashboard, DNS manager, step-by-step hosting guides, abuse reports, terms, and protected admin panel.
- A site-wide motion system: scroll-triggered section reveals, animated page transitions, floating hero artwork, button ripples, hover polish, a reading-progress bar, and accessible focus states. Animations are automatically reduced for visitors who prefer reduced motion.
- SEO foundation: descriptive meta tags, canonical URLs, per-route titles/descriptions, Open Graph and Twitter cards, JSON-LD website/organization/service/FAQ data, `robots.txt`, `sitemap.xml`, and a complete favicon/icon set with a web manifest.
- In-app back navigation: the browser back button returns to the previous screen, and at the first screen it stays inside the app instead of leaving the site.
- Google-only Firebase Authentication in the browser. Every protected API request independently verifies the Firebase ID token on the Worker using Google’s Secure Token signing certificates, issuer, audience, expiry, verified email, and Google provider claim.
- D1 schema and migration with indexes for name availability, user dashboards, DNS, payments, abuse reports, settings, admin activity, guide screenshots, and rate-limit buckets.
- DNS A/CNAME/TXT/NS operations sent **only** from the Worker to the Cloudflare API. Zone token is a Worker secret; records are created with `proxied: false`.
- ZapUPI create-order and order-status flow based on its official website/backend documentation: `POST https://pay.zapupi.com/api/create-order`, same-tab redirect to the returned `payment_url`, `POST https://pay.zapupi.com/api/order-status`, and HTTP 200 `{"status":"ok"}` webhook response. See [ZapUPI's official docs](https://zapupi.com/docs).
- Payment activation is idempotent and server-only. The webhook payload is treated only as a hint; the Worker checks the order ID, status, amount, and environment against ZapUPI's authenticated status API before activation. ZapUPI’s published docs do **not** specify a webhook signature, so this project does not pretend the webhook is signed or trust its fields.
- Admin-editable price and validity. Gateway and imgbb keys are AES-GCM encrypted in D1 with a Worker-only encryption secret; the admin API returns only a mask.
- Logo, banner, guide and abuse-report image uploads are sent from the Worker to imgbb. The imgbb key never goes to the browser.
- Turnstile on login, search, payment, DNS, admin writes and abuse reports; D1-backed rate limits on search, payment, DNS, login, reports and admin writes.
- Daily Worker cron marks expired subdomains and removes DNS records after a seven-day grace period. The dashboard shows an in-app renewal reminder during the final seven days; there is no email provider in this stack.

## Requirements

- Node.js **24.12 or newer** (the current Firebase and Wrangler packages declare this runtime range).
- A Cloudflare account with the `lf1.in` zone on Cloudflare DNS.
- A D1 database.
- A Firebase project with **Google** enabled under Authentication → Sign-in method.
- A Cloudflare Turnstile site/secret key pair.
- A ZapUPI API key and an imgbb API key (added after the app is deployed, from Admin → Settings).

## Run locally

1. Copy `.env.example` to `.env.local` and fill the **public** Firebase Web App configuration plus the Turnstile **site key**. Do not place any server secret in a `VITE_*` variable.
2. Copy `.dev.vars.example` to `.dev.vars` and set local Worker secrets. Use your own local/test values; do not commit `.dev.vars`.
3. Install and start:

   ```bash
   npm install
   npm run dev
   ```

   `npm run dev` builds the SPA, applies local D1 migrations, and starts Wrangler. The app is available at `http://localhost:8787` by default. You can also use `npm run dev:ui` for the Vite UI server on port 5173 while a Worker is running on port 8787.

4. The scheduled expiry task is not automatically triggered by Wrangler local mode. To test it locally, run:

   ```bash
   curl "http://localhost:8787/cdn-cgi/local/scheduled"
   ```

Local sign-in/payment/DNS actions still require the corresponding Firebase, Turnstile, ZapUPI and Cloudflare settings. Without them the app shows setup/error states and does not activate anything.

## Cloudflare setup

### 1. Create D1 and configure the binding

```bash
npx wrangler d1 create free-lelo-db
```

Copy the returned database ID into `wrangler.toml` at `[[d1_databases]].database_id`, replacing the local placeholder. Then apply the migration:

```bash
npm run db:remote
```

The binding name is `DB`; static files use the `ASSETS` binding. Do not remove the indexes in `migrations/0001_initial.sql`—the name/status and owner/status indexes keep the common lookup paths bounded.

### 2. Configure Firebase Google sign-in

- Create a Firebase Web App and enable Google as the only sign-in provider you intend to use.
- Add `lf1.in` to Firebase Authentication → Settings → Authorized domains.
- Put the Web App values in build-time environment variables (or `.env.production` during the build):
  - `VITE_FIREBASE_API_KEY`
  - `VITE_FIREBASE_AUTH_DOMAIN`
  - `VITE_FIREBASE_PROJECT_ID`
  - `VITE_FIREBASE_APP_ID`
- Set the same project ID for the Worker’s `FIREBASE_PROJECT_ID` in `wrangler.toml`.

Firebase is used only for Google Authentication. User, payment, DNS, and settings data live in D1; no Firebase database, storage, or messaging service is used.

### 3. Configure server secrets

Set these in the Cloudflare Worker environment; they must not be `VITE_*` variables:

```bash
npx wrangler secret put ADMIN_EMAILS
npx wrangler secret put SETTINGS_ENCRYPTION_KEY
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put CLOUDFLARE_API_TOKEN
npx wrangler secret put CLOUDFLARE_ZONE_ID
npx wrangler secret put RATE_LIMIT_SALT
```

- `ADMIN_EMAILS`: comma-separated Google email allowlist (for example `owner@example.com,ops@example.com`). Admin access is checked server-side on every request.
- `SETTINGS_ENCRYPTION_KEY`: generate **32 random bytes as 64 hex characters**, for example `openssl rand -hex 32`. Keep a backup; changing it without re-encrypting settings makes saved ZapUPI/imgbb keys unreadable.
- `TURNSTILE_SECRET_KEY`: the secret key; the public site key goes in the frontend build as `VITE_TURNSTILE_SITE_KEY`.
- `CLOUDFLARE_API_TOKEN`: create a custom API token with **Zone → DNS → Edit** and restrict the resource to the **`lf1.in` zone only**. Do not use an account-wide token.
- `CLOUDFLARE_ZONE_ID`: the ID for the `lf1.in` zone. It is server-side configuration; never expose it in client code.
- `RATE_LIMIT_SALT`: a long random Worker secret used to hash IP/user rate-limit buckets.

`ROOT_DOMAIN` and `SITE_URL` are Worker-side values in `wrangler.toml`; keep them set to `lf1.in` and `https://lf1.in` for production.

### 4. Turnstile

Create a Turnstile widget for the deployed hostname and set its public site key at build time as `VITE_TURNSTILE_SITE_KEY`. Set the matching secret with `wrangler secret put TURNSTILE_SECRET_KEY`. The Worker checks the Siteverify result, action, and configured site hostname. Configure the widget for `lf1.in` and any preview hostname you explicitly use.

### 5. Deploy and bind the root hostname

```bash
npm run deploy
```

Attach the Worker to the **root website** `lf1.in` (Worker Custom Domain or a root-only route). Do **not** attach a Worker route to `*.lf1.in`: users’ subdomains must resolve directly to their chosen hosting/DNS provider. The application’s Cloudflare API token is used to manage records within the `lf1.in` zone only; the app never creates or modifies the zone apex `lf1.in` record.

The cron trigger in `wrangler.toml` runs daily at 03:17 UTC. It removes saved tenant records through the Cloudflare API after the seven-day expiry grace period and keeps payment history in D1.

## Admin setup

1. Sign in with a Google email included in `ADMIN_EMAILS`.
2. Open `/admin` → Settings.
3. Set the ZapUPI key and imgbb API key. They are encrypted in D1 and returned only as masked values after saving.
4. Set the price in rupees (default **₹14.00**) and validity period. You can also edit reserved names, blocked words, site name, logo, announcement text/image, and the per-subdomain DNS record cap.
5. Use the Guide screenshots section to upload Vercel/Netlify/Hostinger/InfinityFree screenshots. Uploads are sent to imgbb from the Worker.

The Cloudflare token/zone ID, Firebase project ID, Turnstile secret and admin allowlist remain deployment configuration—not browser-editable admin settings.

## DNS and expiry behavior

- Users can only modify rows for a subdomain they own; ownership is checked on the Worker before every DNS operation.
- Records mode accepts A (valid IPv4), CNAME (hostname) and TXT values. Host labels are relative to that specific subdomain; `@` means its root.
- Nameserver mode requires 2–4 unique FQDN hostnames, rejects IPs, whitespace, `lf1.in` descendants and Cloudflare nameserver hostnames, and creates NS rows at that subdomain name only.
- Switching Records/Nameserver mode removes prior Cloudflare entries before the new mode is stored. The UI warns before switching.
- DNS records always use `proxied: false` (DNS-only). Users are told propagation may take a few minutes to a few hours.
- Expiry reminders are in-dashboard. After expiry, the domain remains renew-able during the seven-day grace period; after grace, its DNS records are removed by the scheduled task.

## Payments and refunds

ZapUPI’s official docs list the PayIn create-order, order-status and webhook flow, but do not publish a webhook-signature scheme or a refund endpoint. The implementation therefore:

1. creates orders server-side with the exact documented endpoint/body fields and redirects in the same tab to the returned `payment_url`;
2. treats webhook bodies and success redirects as untrusted hints;
3. confirms via the server-to-server order-status API using the saved `zap_key`;
4. checks returned order ID, `Success` status, amount and non-test environment before activating;
5. stores a payment once and activates through conditional/idempotent D1 updates, preventing duplicate webhook delivery from extending/activating it twice.

Admin “manual verify” performs the same server-side status check. “Refund notes” are stored in D1 for bookkeeping; an actual refund must be handled in the ZapUPI merchant dashboard unless ZapUPI supplies a documented refund API.

## Useful commands

```bash
npm run typecheck
npm run build
npm run db:local
npm run db:remote
npm run deploy
```
