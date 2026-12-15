PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  photo_url TEXT,
  is_banned INTEGER NOT NULL DEFAULT 0 CHECK (is_banned IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_users_banned_created ON users(is_banned, created_at DESC);

CREATE TABLE IF NOT EXISTS subdomains (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  owner_uid TEXT NOT NULL REFERENCES users(uid),
  mode TEXT CHECK (mode IN ('records', 'nameservers') OR mode IS NULL),
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'active', 'expired', 'suspended', 'deleted')),
  expires_at TEXT,
  activated_at TEXT,
  grace_until TEXT,
  dns_removed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_subdomains_live_name
  ON subdomains(name COLLATE NOCASE) WHERE status <> 'deleted';
CREATE INDEX IF NOT EXISTS idx_subdomains_owner_status_expiry
  ON subdomains(owner_uid, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_subdomains_name_status
  ON subdomains(name COLLATE NOCASE, status);
CREATE INDEX IF NOT EXISTS idx_subdomains_status_expiry
  ON subdomains(status, expires_at);

CREATE TABLE IF NOT EXISTS dns_records (
  id TEXT PRIMARY KEY,
  subdomain_id TEXT NOT NULL REFERENCES subdomains(id),
  type TEXT NOT NULL CHECK (type IN ('A', 'CNAME', 'TXT', 'NS')),
  host TEXT NOT NULL,
  value TEXT NOT NULL,
  cloudflare_record_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_dns_records_subdomain_type
  ON dns_records(subdomain_id, type);
CREATE INDEX IF NOT EXISTS idx_dns_records_subdomain_host
  ON dns_records(subdomain_id, host);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  user_uid TEXT NOT NULL REFERENCES users(uid),
  subdomain_id TEXT NOT NULL REFERENCES subdomains(id),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('purchase', 'renewal')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'review', 'create_failed', 'expired')),
  gateway_txn_id TEXT,
  utr TEXT,
  environment TEXT,
  refund_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payments_user_created
  ON payments(user_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status_created
  ON payments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_subdomain_status
  ON payments(subdomain_id, status);

CREATE TABLE IF NOT EXISTS abuse_reports (
  id TEXT PRIMARY KEY,
  subdomain_name TEXT NOT NULL COLLATE NOCASE,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  contact_email TEXT,
  screenshot_url TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'actioned', 'closed')),
  admin_notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_abuse_status_created
  ON abuse_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_abuse_subdomain
  ON abuse_reports(subdomain_name COLLATE NOCASE, status);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  is_encrypted INTEGER NOT NULL DEFAULT 0 CHECK (is_encrypted IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_settings_updated ON settings(updated_at DESC);

CREATE TABLE IF NOT EXISTS admin_activity (
  id TEXT PRIMARY KEY,
  admin_uid TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_admin_activity_created
  ON admin_activity(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_activity_target
  ON admin_activity(target_type, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS guide_screenshots (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('vercel', 'netlify', 'hostinger', 'infinityfree')),
  label TEXT NOT NULL,
  image_url TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_guide_provider_position
  ON guide_screenshots(provider, position, created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hit_count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_updated ON rate_limits(updated_at);

INSERT OR IGNORE INTO settings(key, value, is_encrypted) VALUES
  ('site_name', 'Free Lelo', 0),
  ('price_paise', '1400', 0),
  ('validity_days', '365', 0),
  ('reserved_names', '["www","mail","ftp","admin","api","root","support","help","billing","status","cdn","ns1","ns2","blog","shop","dashboard"]', 0),
  ('offensive_words', '[]', 0),
  ('logo_url', '', 0),
  ('announcement_text', '', 0),
  ('announcement_image_url', '', 0),
  ('max_records', '20', 0);
