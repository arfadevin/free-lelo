export type AppUser = { uid: string; email: string; displayName: string; isAdmin: boolean };
export type SiteConfig = {
  siteName: string;
  pricePaise: number;
  validityDays: number;
  logoUrl: string;
  announcementText: string;
  announcementImageUrl: string;
  rootDomain: string;
};
export type Subdomain = {
  id: string;
  name: string;
  owner_uid?: string;
  mode: 'records' | 'nameservers' | null;
  status: 'pending_payment' | 'active' | 'expired' | 'suspended' | 'deleted';
  expires_at: string | null;
  activated_at?: string | null;
  created_at: string;
  dns_removed_at?: string | null;
};
export type DnsRecord = {
  id: string;
  subdomain_id: string;
  type: 'A' | 'CNAME' | 'TXT' | 'NS';
  host: string;
  value: string;
  cloudflare_record_id?: string;
  created_at: string;
};
export type GuideScreenshot = { id: string; provider: string; label: string; image_url: string; position: number };
