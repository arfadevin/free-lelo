import type { Env, StoredDnsRecord } from './types';
import { deleteCloudflareRecord } from './cloudflare-dns';

const GRACE_DAYS = 7;

export async function runExpirySweep(env: Env): Promise<void> {
  // Mark past-due domains first. They remain renew-able during and after the DNS grace period.
  await env.DB.prepare(
    `UPDATE subdomains SET status = 'expired', grace_until = datetime(expires_at, '+${GRACE_DAYS} days'), updated_at = CURRENT_TIMESTAMP
     WHERE status = 'active' AND expires_at IS NOT NULL AND datetime(expires_at) <= datetime('now')`,
  ).run();

  const stale = await env.DB.prepare(
    `SELECT id, name FROM subdomains
     WHERE status = 'expired' AND dns_removed_at IS NULL AND expires_at IS NOT NULL
       AND datetime(expires_at) <= datetime('now', '-${GRACE_DAYS} days')
     ORDER BY expires_at ASC LIMIT 100`,
  ).all<{ id: string; name: string }>();

  for (const domain of stale.results || []) {
    const records = await env.DB.prepare('SELECT id, cloudflare_record_id FROM dns_records WHERE subdomain_id = ?')
      .bind(domain.id).all<Pick<StoredDnsRecord, 'id' | 'cloudflare_record_id'>>();
    let allDeleted = true;
    for (const record of records.results || []) {
      try { await deleteCloudflareRecord(env, record.cloudflare_record_id); }
      catch { allDeleted = false; break; }
    }
    if (!allDeleted) continue;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM dns_records WHERE subdomain_id = ?').bind(domain.id),
      env.DB.prepare("UPDATE subdomains SET dns_removed_at = CURRENT_TIMESTAMP, mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'expired'").bind(domain.id),
    ]);
  }

  // Release abandoned reservations after a day, but do not mark their gateway orders expired
  // based only on age. If a late success arrives after the name is released, payment verification
  // moves it to review instead of activating a name that may already belong to someone else.
  await env.DB.prepare(
    `UPDATE subdomains SET status = 'deleted', updated_at = CURRENT_TIMESTAMP
     WHERE status = 'pending_payment' AND created_at <= datetime('now', '-1 day')
       AND NOT EXISTS (SELECT 1 FROM payments WHERE payments.subdomain_id = subdomains.id AND payments.status = 'paid')`,
  ).run();

  // Opportunistic cleanup keeps the rate-limit table small and indexed.
  const currentHour = Math.floor(Date.now() / 1000) - 48 * 60 * 60;
  await env.DB.prepare('DELETE FROM rate_limits WHERE updated_at < ?').bind(currentHour).run();
}
