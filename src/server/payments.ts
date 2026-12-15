import type { Env, StoredSubdomain } from './types';
import { HttpError, newId, normalizeName, paiseToRupees } from './security';
import { getPublicSettings, getSecret } from './settings';

const ZAPUPI_API = 'https://pay.zapupi.com/api';

type ZapOrder = { status?: string; message?: string; order_id?: string; txn_id?: string; payment_url?: string };
type ZapStatus = {
  status?: string;
  message?: string;
  data?: {
    order_id?: string;
    status?: string;
    amount?: string | number;
    pay_amount?: string | number;
    txn_id?: string;
    utr?: string;
    environment?: string;
  };
};

async function zapupiPost<T>(path: string, body: Record<string, string>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${ZAPUPI_API}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new HttpError(502, 'ZapUPI could not be reached. Please try again.');
  }
  const text = await response.text();
  let data: T;
  try { data = JSON.parse(text) as T; } catch { throw new HttpError(502, 'ZapUPI returned an unreadable response.'); }
  if (!response.ok) throw new HttpError(502, 'ZapUPI rejected the request. Please check the saved gateway settings.');
  return data;
}

function parseAmountPaise(value: unknown): number | null {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return null;
  return Math.round(amount * 100);
}

function ensurePaymentUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) throw new HttpError(502, 'ZapUPI did not return a payment link.');
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'pay.zapupi.com') throw new Error('wrong host');
    return url.toString();
  } catch {
    throw new HttpError(502, 'ZapUPI returned an invalid payment link.');
  }
}

export async function createPaymentOrder(
  env: Env,
  input: { uid: string; name: string; type: 'purchase' | 'renewal'; subdomainId?: string },
): Promise<{ orderId: string; paymentUrl: string; amountPaise: number; name: string }> {
  const gatewayKey = await getSecret(env, 'zapupi_key');
  if (!gatewayKey) throw new HttpError(503, 'Payments are not configured yet. Please contact the site admin.');
  const settings = await getPublicSettings(env);
  const amountPaise = settings.pricePaise;
  const id = newId();
  const orderId = `FL${crypto.randomUUID().replaceAll('-', '').toUpperCase()}`;
  let subdomainId = input.subdomainId || '';
  let domainName = input.name;

  if (input.type === 'purchase') {
    domainName = normalizeName(input.name);
    const subId = newId();
    try {
      await env.DB.prepare(
        `INSERT INTO subdomains(id, name, owner_uid, mode, status, created_at, updated_at)
         VALUES (?, ?, ?, NULL, 'pending_payment', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      ).bind(subId, domainName, input.uid).run();
    } catch {
      throw new HttpError(409, 'That subdomain is no longer available. Search for another name.');
    }
    subdomainId = subId;
  } else {
    const existing = await env.DB.prepare('SELECT * FROM subdomains WHERE id = ? AND owner_uid = ? AND status IN (?, ?) LIMIT 1')
      .bind(subdomainId, input.uid, 'active', 'expired').first<StoredSubdomain>();
    if (!existing) throw new HttpError(404, 'Subdomain not found or cannot be renewed.');
    domainName = existing.name;
  }

  await env.DB.prepare(
    `INSERT INTO payments(id, order_id, user_uid, subdomain_id, payment_type, amount_paise, status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
  ).bind(id, orderId, input.uid, subdomainId, input.type, amountPaise).run();

  const base = (env.SITE_URL || 'https://lf1.in').replace(/\/$/, '');
  const payload: Record<string, string> = {
    zap_key: gatewayKey,
    order_id: orderId,
    amount: paiseToRupees(amountPaise),
    remark: `${input.type === 'purchase' ? 'Subdomain' : 'Renewal'} | ${domainName}`,
    webhook_url: `${base}/api/payments/webhook`,
    success_url: `${base}/?payment=success&order_id=${encodeURIComponent(orderId)}`,
    failed_url: `${base}/?payment=failed&order_id=${encodeURIComponent(orderId)}`,
    timeout_url: `${base}/?payment=timeout&order_id=${encodeURIComponent(orderId)}`,
  };

  try {
    const result = await zapupiPost<ZapOrder>('create-order', payload);
    if (result.status !== 'success') throw new HttpError(502, result.message || 'ZapUPI could not create the payment order.');
    if (result.order_id && result.order_id !== orderId) throw new HttpError(502, 'ZapUPI returned an unexpected order ID.');
    const paymentUrl = ensurePaymentUrl(result.payment_url);
    await env.DB.prepare('UPDATE payments SET gateway_txn_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(result.txn_id || null, id).run();
    return { orderId, paymentUrl, amountPaise, name: domainName };
  } catch (error) {
    await env.DB.prepare("UPDATE payments SET status = 'create_failed', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .bind(id).run().catch(() => undefined);
    if (input.type === 'purchase') {
      await env.DB.prepare("UPDATE subdomains SET status = 'deleted', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment'")
        .bind(subdomainId).run().catch(() => undefined);
    }
    throw error;
  }
}

async function fetchZapupiStatus(env: Env, orderId: string): Promise<NonNullable<ZapStatus['data']>> {
  const gatewayKey = await getSecret(env, 'zapupi_key');
  if (!gatewayKey) throw new HttpError(503, 'ZapUPI credentials are not configured.');
  const result = await zapupiPost<ZapStatus>('order-status', { zap_key: gatewayKey, order_id: orderId });
  if (result.status !== 'success' || !result.data) throw new HttpError(502, result.message || 'ZapUPI could not verify this payment.');
  return result.data;
}

export async function confirmAndApplyPayment(env: Env, orderId: string): Promise<{ status: string; subdomainId: string | null }> {
  if (!/^[A-Za-z0-9_-]{6,100}$/.test(orderId)) throw new HttpError(400, 'Invalid payment order ID.');
  const payment = await env.DB.prepare('SELECT * FROM payments WHERE order_id = ? LIMIT 1')
    .bind(orderId).first<{
      id: string; order_id: string; subdomain_id: string; amount_paise: number; status: string;
      user_uid: string; payment_type: string; gateway_txn_id: string | null;
    }>();
  if (!payment) return { status: 'not_found', subdomainId: null };
  if (payment.status === 'paid') return { status: 'paid', subdomainId: payment.subdomain_id };
  if (payment.status === 'create_failed' || payment.status === 'expired') return { status: payment.status, subdomainId: payment.subdomain_id };

  // ZapUPI documents do not define a webhook signature. The callback is treated only as a hint;
  // this credential-authenticated server-to-server status response is the payment authority.
  const remote = await fetchZapupiStatus(env, orderId);
  if (!remote.order_id || remote.order_id !== orderId) throw new HttpError(502, 'ZapUPI status did not match the stored order.');
  const actualPaise = parseAmountPaise(remote.amount);
  if (!actualPaise || actualPaise !== payment.amount_paise) {
    await env.DB.prepare("UPDATE payments SET status = 'review', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .bind(payment.id).run();
    return { status: 'review', subdomainId: payment.subdomain_id };
  }
  if (remote.environment === 'test') {
    await env.DB.prepare("UPDATE payments SET status = 'review', environment = 'test', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .bind(payment.id).run();
    return { status: 'review', subdomainId: payment.subdomain_id };
  }

  const currentDomain = await env.DB.prepare('SELECT status FROM subdomains WHERE id = ? LIMIT 1')
    .bind(payment.subdomain_id).first<{ status: string }>();
  if (remote.status === 'Success' && (!currentDomain || currentDomain.status === 'deleted' || currentDomain.status === 'suspended')) {
    await env.DB.prepare("UPDATE payments SET status = 'review', gateway_txn_id = COALESCE(?, gateway_txn_id), utr = ?, environment = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'")
      .bind(remote.txn_id || null, remote.utr || null, remote.environment || null, payment.id).run();
    return { status: 'review', subdomainId: payment.subdomain_id };
  }

  const status = remote.status;
  if (status !== 'Success' && status !== 'Failed' && status !== 'Pending') {
    return { status: 'pending', subdomainId: payment.subdomain_id };
  }
  if (status === 'Pending') return { status: 'pending', subdomainId: payment.subdomain_id };

  const nextStatus = status === 'Success' ? 'paid' : 'failed';
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '');
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE payments SET status = ?, gateway_txn_id = COALESCE(?, gateway_txn_id), utr = ?, environment = ?, paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, ?) ELSE paid_at END, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending'`,
    ).bind(nextStatus, remote.txn_id || null, remote.utr || null, remote.environment || null, nextStatus, now, payment.id),
    ...(nextStatus === 'paid' ? [
      env.DB.prepare(
        `UPDATE subdomains SET status = 'active',
         expires_at = CASE
           WHEN expires_at IS NOT NULL AND datetime(expires_at) > datetime('now') THEN datetime(expires_at, '+' || (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'validity_days') || ' days')
           ELSE datetime('now', '+' || (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'validity_days') || ' days')
         END,
         activated_at = COALESCE(activated_at, CURRENT_TIMESTAMP),
         grace_until = NULL, dns_removed_at = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('pending_payment', 'active', 'expired')
         AND EXISTS (SELECT 1 FROM payments WHERE id = ? AND status = 'paid')`,
      ).bind(payment.subdomain_id, payment.id),
    ] : payment.payment_type === 'purchase' ? [
      env.DB.prepare("UPDATE subdomains SET status = 'deleted', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment'").bind(payment.subdomain_id),
    ] : []),
  ]);

  const updated = await env.DB.prepare('SELECT status FROM payments WHERE id = ? LIMIT 1').bind(payment.id).first<{ status: string }>();
  return { status: updated?.status || nextStatus, subdomainId: payment.subdomain_id };
}

export async function confirmWebhookHint(env: Env, request: Request): Promise<void> {
  try {
    const payload = await request.json() as { order_id?: unknown };
    if (typeof payload.order_id !== 'string') return;
    await confirmAndApplyPayment(env, payload.order_id);
  } catch {
    // Per ZapUPI's documented webhook contract, always acknowledge with HTTP 200.
    // The customer-facing status is confirmed by the authenticated order-status API.
  }
}
