import type { Env, StoredDnsRecord, StoredSubdomain } from './types';
import { HttpError, newId, normalizeName } from './security';

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const MAX_RECORDS = 20;

type CfRecord = {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
};

type CfResponse<T> = { success?: boolean; errors?: { message?: string }[]; result?: T };

async function cfRequest<T>(env: Env, path: string, method = 'GET', body?: unknown): Promise<T> {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ZONE_ID) {
    throw new HttpError(503, 'Cloudflare DNS is not configured yet.');
  }
  let response: Response;
  try {
    response = await fetch(`${CLOUDFLARE_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new HttpError(502, 'Cloudflare DNS is temporarily unreachable.');
  }
  const payload = await response.json().catch(() => null) as CfResponse<T> | null;
  if (!response.ok || !payload?.success) {
    const message = payload?.errors?.map((item) => item.message).filter(Boolean).join('; ');
    throw new HttpError(502, message || 'Cloudflare rejected the DNS change.');
  }
  return payload.result as T;
}

function fqdnFor(env: Env, domain: StoredSubdomain, host: string): string {
  const root = (env.ROOT_DOMAIN || 'lf1.in').toLowerCase();
  const label = domain.name.toLowerCase();
  if (label === root || label.includes('.') || !/^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/.test(label)) {
    throw new HttpError(400, 'This subdomain name cannot be used for DNS.');
  }
  const suffix = `${label}.${root}`;
  if (host === '@') return suffix;
  const cleanHost = host.trim().toLowerCase().replace(/\.$/, '');
  if (!cleanHost || cleanHost.length > 120 || cleanHost.startsWith('.') || cleanHost.endsWith('.') || cleanHost.includes('..')) {
    throw new HttpError(400, 'Enter a valid host label.');
  }
  const labels = cleanHost.split('.');
  if (labels.some((part) => part.length < 1 || part.length > 63 || !/^[a-z0-9_*-]+$/.test(part))) {
    throw new HttpError(400, 'Host labels may use letters, numbers, hyphens, and underscores.');
  }
  const full = `${cleanHost}.${suffix}`;
  if (full === root || !full.endsWith(`.${root}`)) throw new HttpError(400, 'DNS changes are limited to your own subdomain.');
  return full;
}

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

function isIpv6(value: string): boolean {
  return value.includes(':') && /^[0-9a-f:]+$/i.test(value);
}

export function validateRecordInput(typeValue: unknown, hostValue: unknown, valueInput: unknown): { type: 'A' | 'CNAME' | 'TXT'; host: string; value: string } {
  const type = typeof typeValue === 'string' ? typeValue.toUpperCase() : '';
  if (!['A', 'CNAME', 'TXT'].includes(type)) throw new HttpError(400, 'Choose an A, CNAME, or TXT record.');
  const host = typeof hostValue === 'string' ? hostValue.trim().toLowerCase() : '';
  if (host !== '@' && (!host || host.length > 120 || host.startsWith('.') || host.endsWith('.') || host.includes('..') || host.split('.').some((label) => !/^[a-z0-9_-]{1,63}$/.test(label)))) {
    throw new HttpError(400, 'Enter @ or a valid host label, for example _vercel.');
  }
  if (typeof valueInput !== 'string') throw new HttpError(400, 'Enter a DNS value.');
  const value = valueInput.trim();
  if (!value || value.length > 255 || /[\u0000-\u001f\u007f]/.test(value)) throw new HttpError(400, 'DNS value is empty or too long.');
  if (type === 'A' && !isIpv4(value)) throw new HttpError(400, 'A records need a valid IPv4 address.');
  if (type === 'CNAME') {
    const target = value.toLowerCase().replace(/\.$/, '');
    const labels = target.split('.');
    if (isIpv4(target) || isIpv6(target) || target.length > 253 || labels.length < 2 || labels.some((label) => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
      throw new HttpError(400, 'CNAME value must be a valid hostname, not an IP address.');
    }
  }
  if (type === 'TXT' && value.length > 255) throw new HttpError(400, 'TXT value must be 255 characters or fewer.');
  // The actual FQDN is created only after ownership has been verified by the route handler.
  return { type: type as 'A' | 'CNAME' | 'TXT', host, value };
}

export function validateNameservers(input: unknown, rootDomain: string): string[] {
  if (!Array.isArray(input)) throw new HttpError(400, 'Enter two to four nameservers, one per line.');
  const values = input.map((item) => {
    if (typeof item !== 'string') throw new HttpError(400, 'Invalid nameserver hostname.');
    return item.trim().toLowerCase().replace(/\.$/, '');
  }).filter(Boolean);
  if (values.length < 2 || values.length > 4) throw new HttpError(400, 'Enter between two and four nameservers.');
  const unique = [...new Set(values)];
  if (unique.length !== values.length) throw new HttpError(400, 'Nameservers must be unique.');
  const root = rootDomain.toLowerCase();
  for (const value of values) {
    const labels = value.split('.');
    if (value.length > 253 || labels.length < 2 || isIpv4(value) || isIpv6(value) || /\s/.test(value) || labels.some((label) => label.length < 1 || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) {
      throw new HttpError(400, 'Each nameserver must be a valid hostname, not an IP address.');
    }
    if (value === root || value.endsWith(`.${root}`)) throw new HttpError(400, 'Nameservers cannot point to lf1.in or one of its subdomains.');
    if (value === 'cloudflare.com' || value.endsWith('.cloudflare.com') || value.endsWith('.ns.cloudflare.com')) {
      throw new HttpError(400, 'Do not use Cloudflare nameservers here.');
    }
  }
  return values;
}

export async function insertDnsRecord(
  env: Env,
  domain: StoredSubdomain,
  type: 'A' | 'CNAME' | 'TXT' | 'NS',
  host: string,
  value: string,
): Promise<StoredDnsRecord> {
  const name = fqdnFor(env, domain, host);
  const currentCount = await env.DB.prepare('SELECT COUNT(*) AS count FROM dns_records WHERE subdomain_id = ?').bind(domain.id).first<{ count: number }>();
  const maxSetting = type === 'NS' ? null : await env.DB.prepare('SELECT value FROM settings WHERE key = ? LIMIT 1').bind('max_records').first<{ value: string }>();
  const maxRecords = type === 'NS' ? 4 : Math.min(MAX_RECORDS, Math.max(1, Number(maxSetting?.value) || MAX_RECORDS));
  if ((currentCount?.count || 0) >= maxRecords) throw new HttpError(400, `This subdomain can have at most ${maxRecords} DNS records.`);

  const cfRecord = await cfRequest<CfRecord>(env, `/zones/${encodeURIComponent(env.CLOUDFLARE_ZONE_ID)}/dns_records`, 'POST', {
    type,
    name,
    content: value,
    ttl: 1,
    proxied: false,
  });
  try {
    const id = newId();
    await env.DB.prepare(
      `INSERT INTO dns_records(id, subdomain_id, type, host, value, cloudflare_record_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(id, domain.id, type, host, value, cfRecord.id).run();
    const afterInsert = await env.DB.prepare('SELECT COUNT(*) AS count FROM dns_records WHERE subdomain_id = ?').bind(domain.id).first<{ count: number }>();
    if ((afterInsert?.count || 0) > maxRecords) {
      await env.DB.prepare('DELETE FROM dns_records WHERE id = ?').bind(id).run();
      throw new HttpError(409, 'The DNS record limit was reached by another request. Try again.');
    }
    return {
      id,
      subdomain_id: domain.id,
      type,
      host,
      value,
      cloudflare_record_id: cfRecord.id,
      created_at: new Date().toISOString(),
    };
  } catch (error) {
    await deleteCloudflareRecord(env, cfRecord.id).catch(() => undefined);
    throw error;
  }
}

export async function updateDnsRecord(
  env: Env,
  domain: StoredSubdomain,
  record: StoredDnsRecord,
  type: 'A' | 'CNAME' | 'TXT',
  host: string,
  value: string,
): Promise<StoredDnsRecord> {
  const name = fqdnFor(env, domain, host);
  await cfRequest<CfRecord>(env, `/zones/${encodeURIComponent(env.CLOUDFLARE_ZONE_ID)}/dns_records/${encodeURIComponent(record.cloudflare_record_id)}`, 'PUT', {
    type,
    name,
    content: value,
    ttl: 1,
    proxied: false,
  });
  await env.DB.prepare('UPDATE dns_records SET type = ?, host = ?, value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND subdomain_id = ?')
    .bind(type, host, value, record.id, domain.id).run();
  return { ...record, type, host, value };
}

export async function deleteCloudflareRecord(env: Env, recordId: string): Promise<void> {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ZONE_ID) throw new HttpError(503, 'Cloudflare DNS is not configured yet.');
  let response: Response;
  try {
    response = await fetch(`${CLOUDFLARE_API}/zones/${encodeURIComponent(env.CLOUDFLARE_ZONE_ID)}/dns_records/${encodeURIComponent(recordId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new HttpError(502, 'Cloudflare DNS is temporarily unreachable.');
  }
  if (response.status === 404) return;
  const data = await response.json().catch(() => null) as CfResponse<unknown> | null;
  if (!response.ok || !data?.success) throw new HttpError(502, data?.errors?.map((item) => item.message).filter(Boolean).join('; ') || 'Cloudflare rejected the DNS deletion.');
}

export async function deleteAllDomainDns(env: Env, subdomainId: string): Promise<void> {
  const rows = await env.DB.prepare('SELECT id, cloudflare_record_id FROM dns_records WHERE subdomain_id = ?')
    .bind(subdomainId).all<{ id: string; cloudflare_record_id: string }>();
  for (const row of rows.results || []) await deleteCloudflareRecord(env, row.cloudflare_record_id);
  await env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(subdomainId).run();
}

export async function replaceNameservers(env: Env, domain: StoredSubdomain, nameservers: string[], rootDomain: string): Promise<StoredDnsRecord[]> {
  const current = await env.DB.prepare('SELECT * FROM dns_records WHERE subdomain_id = ?').bind(domain.id).all<StoredDnsRecord>();
  for (const record of current.results || []) await deleteCloudflareRecord(env, record.cloudflare_record_id);
  await env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(domain.id).run();

  const created: StoredDnsRecord[] = [];
  try {
    const refreshed = { ...domain, mode: 'nameservers' as const };
    for (const server of validateNameservers(nameservers, rootDomain)) {
      const record = await insertDnsRecord(env, refreshed, 'NS', '@', server);
      created.push(record);
    }
    return created;
  } catch (error) {
    for (const record of created) await deleteCloudflareRecord(env, record.cloudflare_record_id).catch(() => undefined);
    await env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(domain.id).run();
    throw error;
  }
}

export async function getOwnedSubdomain(env: Env, subdomainId: string, uid: string): Promise<StoredSubdomain> {
  const row = await env.DB.prepare('SELECT * FROM subdomains WHERE id = ? AND owner_uid = ? AND status <> ? LIMIT 1')
    .bind(subdomainId, uid, 'deleted').first<StoredSubdomain>();
  if (!row) throw new HttpError(404, 'Subdomain not found.');
  return row;
}

export async function ensureDomainCanManage(domain: StoredSubdomain): Promise<void> {
  const expiry = domain.expires_at
    ? new Date(domain.expires_at.includes('T') ? domain.expires_at : `${domain.expires_at.replace(' ', 'T')}Z`).getTime()
    : 0;
  if (domain.status !== 'active' || !expiry || expiry <= Date.now()) {
    throw new HttpError(409, 'DNS can only be changed while this subdomain is active and unexpired. Renew it or contact support.');
  }
}
