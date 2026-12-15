export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ROOT_DOMAIN: string;
  SITE_URL: string;
  FIREBASE_PROJECT_ID: string;
  ADMIN_EMAILS: string;
  SETTINGS_ENCRYPTION_KEY: string;
  TURNSTILE_SECRET_KEY: string;
  CLOUDFLARE_API_TOKEN: string;
  CLOUDFLARE_ZONE_ID: string;
  RATE_LIMIT_SALT: string;
}

export interface Principal {
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  isAdmin: boolean;
}

export interface PublicSettings {
  siteName: string;
  pricePaise: number;
  validityDays: number;
  logoUrl: string;
  announcementText: string;
  announcementImageUrl: string;
  rootDomain: string;
}

export interface StoredDnsRecord {
  id: string;
  subdomain_id: string;
  type: 'A' | 'CNAME' | 'TXT' | 'NS';
  host: string;
  value: string;
  cloudflare_record_id: string;
  created_at: string;
}

export interface StoredSubdomain {
  id: string;
  name: string;
  owner_uid: string;
  mode: 'records' | 'nameservers' | null;
  status: 'pending_payment' | 'active' | 'expired' | 'suspended' | 'deleted';
  expires_at: string | null;
  activated_at: string | null;
  grace_until: string | null;
  dns_removed_at: string | null;
  created_at: string;
  updated_at: string;
}
