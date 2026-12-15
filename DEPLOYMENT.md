# Deployment Guide — Free Lelo

This project runs as a single Cloudflare Worker with D1 (SQLite), Firebase Google sign-in, Cloudflare Turnstile, ZapUPI payments, Cloudflare DNS, and imgbb uploads. GitHub Actions can build and deploy it automatically on every push to `main`.

---

## 1. Accounts and domain requirements

You need the following accounts and access:

| Service | What you need | Where it is used |
| --- | --- | --- |
| Cloudflare | Account with the root domain (for example `lf1.in`) added as a zone on Cloudflare DNS | Worker hosting, D1 database, DNS API |
| Firebase | Firebase project with **Google** enabled under Authentication → Sign-in method | Browser Google login and server-side ID token verification |
| Cloudflare Turnstile | One widget with a Site Key and a Secret Key | Login, search, payment, DNS, admin, and report forms |
| GitHub | Repository with Actions enabled | Automatic build and deployment |
| ZapUPI | Merchant API key (added later from the Admin panel) | Payment order creation and verification |
| imgbb | API key (added later from the Admin panel) | Logo, banner, guide screenshot, and report screenshot uploads |

> If your root domain is not `lf1.in`, update `ROOT_DOMAIN` and `SITE_URL` in `wrangler.toml`, and update the hard-coded `lf1.in` labels in the UI and README where applicable.

---

## 2. Cloudflare setup

### 2.1 Create the D1 database

```bash
npx wrangler login
npx wrangler d1 create free-lelo-db
```

Copy the returned `database_id` into `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "free-lelo-db"
database_id = "YOUR_REAL_DATABASE_ID_HERE"
migrations_dir = "migrations"
```

Apply the migration locally or remotely when needed:

```bash
npm run db:local      # local Wrangler dev
npm run db:remote     # remote D1 database
```

The GitHub Actions workflow also applies remote migrations automatically before deploy.

### 2.2 Create a Cloudflare API token for DNS management

In Cloudflare Dashboard → My Profile → API Tokens → Create Token, create a custom token with:

- Permission: **Zone → DNS → Edit**
- Zone Resources: include only your root domain zone (for example `lf1.in`)

Also copy the **Zone ID** from the domain's Overview page.

### 2.3 Generate server secrets

Generate a 32-byte encryption key and a random rate-limit salt:

```bash
openssl rand -hex 32    # SETTINGS_ENCRYPTION_KEY (64 hex characters)
openssl rand -hex 24    # RATE_LIMIT_SALT
```

### 2.4 Set Worker secrets (one-time)

Run these commands from the project folder after `npx wrangler login`:

```bash
npx wrangler secret put ADMIN_EMAILS              # comma-separated Google admin emails
npx wrangler secret put SETTINGS_ENCRYPTION_KEY   # 64 hex characters
npx wrangler secret put TURNSTILE_SECRET_KEY      # Turnstile secret key
npx wrangler secret put CLOUDFLARE_API_TOKEN      # DNS edit token for the zone
npx wrangler secret put CLOUDFLARE_ZONE_ID        # zone ID of lf1.in
npx wrangler secret put RATE_LIMIT_SALT           # long random string
```

Also update `FIREBASE_PROJECT_ID` in `wrangler.toml` from `replace-with-your-firebase-project-id` to your real Firebase project ID.

Worker secrets stay in Cloudflare and are not deleted by normal deployments, so they do not need to be repeated in GitHub Actions.

---

## 3. Firebase setup

1. Go to the Firebase Console and create a project.
2. Open **Authentication → Sign-in method** and enable **Google**.
3. Add your production hostname (for example `lf1.in`) under **Authentication → Settings → Authorized domains**.
4. Create a Web App and copy its configuration values:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_APP_ID`
5. Put the same project ID into `wrangler.toml` as `FIREBASE_PROJECT_ID`.

---

## 4. Cloudflare Turnstile setup

1. Go to Cloudflare Dashboard → Turnstile → Add a site.
2. Add your production hostname (`lf1.in`) as the widget hostname.
3. Copy the **Site Key** → used as `VITE_TURNSTILE_SITE_KEY` in the frontend build.
4. Copy the **Secret Key** → used as `TURNSTILE_SECRET_KEY` in Worker secrets.

For local testing on `localhost`, either add `localhost` to the Turnstile widget hostnames or use Cloudflare's test keys.

---

## 5. Payment and image upload keys (Admin panel)

After the first deployment:

1. Sign in with a Google email that is listed in `ADMIN_EMAILS`.
2. Open `/admin` → Settings.
3. Save the **ZapUPI key** and **imgbb API key**. They are encrypted in D1 with `SETTINGS_ENCRYPTION_KEY` and are returned only as masked values.
4. Configure price, validity, reserved names, blocked words, logo, banner, and guide screenshots as needed.

---

## 6. GitHub repository and automatic deployment

### 6.1 Create the repository and push

```bash
git init -b main
git add .
git commit -m "Initial commit: Free Lelo"
gh repo create arfadevin/free-lelo --public --source=. --remote=origin --push
```

If the repository already exists, add the remote and push:

```bash
git remote add origin https://github.com/arfadevin/free-lelo.git
git push -u origin main
```

### 6.2 Add GitHub Actions secrets

Go to GitHub → Repository → **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret name | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with Worker Scripts: Edit + D1: Edit + Zone: Read (plus DNS: Edit for the Worker runtime secret is not required here) |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| `VITE_FIREBASE_API_KEY` | Firebase Web App API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase auth domain |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID |
| `VITE_FIREBASE_APP_ID` | Firebase Web App ID |
| `VITE_TURNSTILE_SITE_KEY` | Turnstile Site Key |

> Note: the GitHub Actions `CLOUDFLARE_API_TOKEN` is used by Wrangler to deploy the Worker and apply D1 migrations. It needs at least Worker Scripts: Edit, D1: Edit, and Account/Zone read access. The token saved as a **Worker secret** with the same name is the DNS-only token used by the application runtime; you may use a separate scoped token for it.

### 6.3 Automatic deployment

After the first push to `main`, the workflow `.github/workflows/deploy.yml` runs automatically:

1. Installs dependencies with `npm ci`
2. Builds the React frontend with the Firebase and Turnstile build variables
3. Applies remote D1 migrations
4. Deploys the Worker with `wrangler deploy`

You can also trigger a deploy manually from GitHub → **Actions → Deploy to Cloudflare Workers → Run workflow**.

### 6.4 Attach the custom domain (root website)

`workers_dev = true` is enabled in `wrangler.toml`, so the Worker is available on its `*.workers.dev` URL after the first deploy. To serve it on the root domain:

1. Cloudflare Dashboard → Workers & Pages → `free-lelo` → Settings → Domains & Routes → Add Custom Domain → enter `lf1.in`.
2. Do **not** create a wildcard route for `*.lf1.in`; customer subdomains must resolve to their own hosting providers.

---

## 7. Local development and preview

Standard Wrangler commands (on a machine where `workerd` runs natively):

```bash
npm install
npm run dev          # builds SPA, applies local migrations, starts Wrangler on :8787
npm run dev:ui       # Vite UI server on :5173
```

On Android/Termux (or any environment where `workerd` cannot start), use the included Node local runner:

```bash
node local-dev.mjs   # http://localhost:8790
```

It bundles the same Worker source, emulates D1 with `node:sqlite`, serves `dist/`, and exposes `/cdn-cgi/local/scheduled` for testing the expiry task.

Without Firebase, Turnstile, ZapUPI, or Cloudflare credentials the app intentionally shows setup states and does not activate anything.

---

## 8. Post-deploy checklist

- [ ] `https://<worker-subdomain>.workers.dev/api/health` returns `{"ok":true,"service":"free-lelo"}`
- [ ] Home page loads and `/api/public/config` returns site settings
- [ ] Google sign-in succeeds and creates a user session
- [ ] Turnstile passes on search, login, payment, DNS, admin, and report forms
- [ ] Admin email from `ADMIN_EMAILS` can open `/admin`
- [ ] ZapUPI and imgbb keys are saved from Admin → Settings
- [ ] Test subdomain checkout, payment verification, DNS record add/edit/delete, renewal, and abuse report flow
- [ ] Custom domain `lf1.in` is attached to the Worker
- [ ] `/cdn-cgi/local/scheduled` works in local mode; production cron runs at 03:17 UTC daily
