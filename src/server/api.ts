import type { Env, Principal, StoredDnsRecord, StoredSubdomain } from './types';
import { authenticate, authenticateAdmin, verifyFirebaseToken } from './auth';
import {
  deleteAllDomainDns,
  deleteCloudflareRecord,
  ensureDomainCanManage,
  getOwnedSubdomain,
  insertDnsRecord,
  replaceNameservers,
  updateDnsRecord,
  validateNameservers,
  validateRecordInput,
} from './cloudflare-dns';
import { confirmAndApplyPayment, confirmWebhookHint, createPaymentOrder } from './payments';
import { getAdminSettings, getNameLists, getPublicSettings, getSecret, logAdminAction, putSetting } from './settings';
import {
  amountToPaise,
  asString,
  enforceRateLimit,
  fail,
  HttpError,
  isPlainObject,
  isValidEmail,
  json,
  newId,
  normalizeName,
  paiseToRupees,
  readJson,
  requireTurnstile,
  safeUrl,
} from './security';

function adminOrThrow(principal: Principal): void {
  if (!principal.isAdmin) throw new HttpError(403, 'Admin access is required.', 'admin_required');
}

async function validateNamePolicy(env: Env, rawName: unknown): Promise<string> {
  const name = normalizeName(rawName);
  const lists = await getNameLists(env);
  if (lists.reserved.includes(name)) throw new HttpError(400, 'That name is reserved. Try another one.', 'reserved_name');
  const offensive = lists.offensive.filter((word) => word && word.length >= 2);
  if (offensive.some((word) => name.includes(word))) throw new HttpError(400, 'Please choose a different name.', 'blocked_name');
  return name;
}

async function nameIsAvailable(env: Env, name: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM subdomains WHERE name = ? COLLATE NOCASE AND status <> 'deleted' LIMIT 1")
    .bind(name).first<{ id: string }>();
  return !row;
}

async function requireUser(request: Request, env: Env): Promise<Principal> {
  return authenticate(request, env);
}

async function requireAdmin(request: Request, env: Env): Promise<Principal> {
  return authenticateAdmin(request, env);
}

async function parseMultipart(request: Request): Promise<FormData> {
  const size = Number(request.headers.get('content-length') || 0);
  if (size > 6 * 1024 * 1024) throw new HttpError(413, 'Upload is too large. Keep images under 5 MB.');
  try { return await request.formData(); } catch { throw new HttpError(400, 'Invalid form upload.'); }
}

async function uploadToImgbb(env: Env, file: File): Promise<string> {
  const key = await getSecret(env, 'imgbb_api_key');
  if (!key) throw new HttpError(503, 'Image uploads are not configured yet.');
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) throw new HttpError(413, 'Choose an image smaller than 5 MB.');
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new HttpError(400, 'Upload a JPEG, PNG, WebP, or GIF image.');
  }
  const body = new FormData();
  body.set('image', file, file.name || 'upload-image');
  let response: Response;
  try {
    // imgbb requires its API key as a query parameter. This request is server-to-server only.
    response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new HttpError(502, 'Image host is temporarily unreachable.');
  }
  const result = await response.json().catch(() => null) as { success?: boolean; data?: { url?: string; display_url?: string } } | null;
  if (!response.ok || !result?.success) throw new HttpError(502, 'Image host rejected the upload. Check the imgbb API key in Admin Settings.');
  const url = result.data?.url || result.data?.display_url || '';
  return safeUrl(url, ['ibb.co', 'imgbb.com']);
}

async function auditAndReply<T>(env: Env, principal: Principal, action: string, targetType: string, targetId: string | null, details: Record<string, unknown>, body: T): Promise<Response> {
  await logAdminAction(env, principal.uid, action, targetType, targetId, details);
  return json(body);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

async function publicGuideScreenshots(env: Env): Promise<Response> {
  const result = await env.DB.prepare('SELECT id, provider, label, image_url, position FROM guide_screenshots ORDER BY provider, position, created_at')
    .all<{ id: string; provider: string; label: string; image_url: string; position: number }>();
  return json({ screenshots: result.results || [] });
}

async function handleAdmin(request: Request, env: Env, path: string, url: URL): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (request.method === 'GET' && path === '/api/admin/overview') {
    const [users, active, total, revenue, openReports, recent] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM subdomains WHERE status = 'active' AND expires_at > datetime('now')").first<{ count: number }>(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM subdomains WHERE status <> 'deleted'").first<{ count: number }>(),
      env.DB.prepare("SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments WHERE status = 'paid'").first<{ total: number }>(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM abuse_reports WHERE status IN ('open', 'reviewed')").first<{ count: number }>(),
      env.DB.prepare('SELECT id, action, target_type, target_id, details_json, created_at FROM admin_activity ORDER BY created_at DESC LIMIT 8').all(),
    ]);
    return json({
      totals: { users: users?.count || 0, activeSubdomains: active?.count || 0, subdomains: total?.count || 0, revenuePaise: revenue?.total || 0, openReports: openReports?.count || 0 },
      recentActivity: recent.results || [],
    });
  }

  if (request.method === 'GET' && path === '/api/admin/users') {
    const search = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const pattern = `%${escapeLike(search)}%`;
    const users = await env.DB.prepare(
      `SELECT u.uid, u.email, u.display_name, u.photo_url, u.is_banned, u.created_at, u.last_login_at,
        (SELECT COUNT(*) FROM subdomains s WHERE s.owner_uid = u.uid AND s.status = 'active') AS active_subdomains
       FROM users u
       WHERE (? = '' OR u.email LIKE ? ESCAPE '\\' COLLATE NOCASE OR u.display_name LIKE ? ESCAPE '\\' COLLATE NOCASE OR u.uid LIKE ? ESCAPE '\\')
       ORDER BY u.created_at DESC LIMIT 100`,
    ).bind(search, pattern, pattern, pattern).all();
    return json({ users: users.results || [] });
  }

  const userAction = path.match(/^\/api\/admin\/users\/([^/]+)\/(ban|unban)$/);
  if (request.method === 'POST' && userAction) {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const targetUid = decodeURIComponent(userAction[1]);
    const action = userAction[2];
    if (targetUid === admin.uid && action === 'ban') throw new HttpError(400, 'You cannot ban your own admin account.');
    const target = await env.DB.prepare('SELECT uid, email FROM users WHERE uid = ? LIMIT 1').bind(targetUid).first<{ uid: string; email: string }>();
    if (!target) throw new HttpError(404, 'User not found.');
    if ((env.ADMIN_EMAILS || '').split(',').map((item) => item.trim().toLowerCase()).includes(target.email.toLowerCase()) && action === 'ban') {
      throw new HttpError(400, 'An allow-listed admin cannot be banned here.');
    }
    const banned = action === 'ban' ? 1 : 0;
    await env.DB.prepare('UPDATE users SET is_banned = ? WHERE uid = ?').bind(banned, targetUid).run();
    return auditAndReply(env, admin, `user.${action}`, 'user', targetUid, { email: target.email }, { ok: true, isBanned: !!banned });
  }

  if (request.method === 'GET' && path === '/api/admin/subdomains') {
    const search = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const pattern = `%${escapeLike(search)}%`;
    const domains = await env.DB.prepare(
      `SELECT s.*, u.email AS owner_email, u.display_name AS owner_name
       FROM subdomains s JOIN users u ON u.uid = s.owner_uid
       WHERE s.status <> 'deleted' AND (? = '' OR s.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR u.email LIKE ? ESCAPE '\\' COLLATE NOCASE)
       ORDER BY s.created_at DESC LIMIT 100`,
    ).bind(search, pattern, pattern).all<StoredSubdomain & { owner_email: string; owner_name: string }>();
    const rows = domains.results || [];
    const records: Record<string, StoredDnsRecord[]> = {};
    if (rows.length) {
      const placeholders = rows.map(() => '?').join(',');
      const result = await env.DB.prepare(`SELECT * FROM dns_records WHERE subdomain_id IN (${placeholders}) ORDER BY type, host`)
        .bind(...rows.map((row) => row.id)).all<StoredDnsRecord>();
      for (const record of result.results || []) (records[record.subdomain_id] ||= []).push(record);
    }
    return json({ subdomains: rows.map((row) => ({ ...row, records: records[row.id] || [] })) });
  }

  if (request.method === 'POST' && path === '/api/admin/subdomains/assign') {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const body = await readJson(request);
    const email = asString(body.email, 254).toLowerCase();
    if (!isValidEmail(email)) throw new HttpError(400, 'Enter a valid account email.');
    const name = await validateNamePolicy(env, body.name);
    if (!await nameIsAvailable(env, name)) throw new HttpError(409, 'That subdomain is already claimed.');
    const user = await env.DB.prepare('SELECT uid FROM users WHERE email = ? COLLATE NOCASE LIMIT 1').bind(email).first<{ uid: string }>();
    if (!user) throw new HttpError(404, 'This user must sign in once before a subdomain can be assigned.');
    const validity = await env.DB.prepare('SELECT value FROM settings WHERE key = ? LIMIT 1').bind('validity_days').first<{ value: string }>();
    const days = Math.max(30, Math.min(3650, Number(validity?.value) || 365));
    const id = newId();
    try {
      await env.DB.prepare(
        `INSERT INTO subdomains(id, name, owner_uid, mode, status, expires_at, activated_at)
         VALUES (?, ?, ?, NULL, 'active', datetime('now', '+' || ? || ' days'), CURRENT_TIMESTAMP)`,
      ).bind(id, name, user.uid, days).run();
    } catch {
      throw new HttpError(409, 'That subdomain is already claimed.');
    }
    return auditAndReply(env, admin, 'subdomain.assign', 'subdomain', id, { name, ownerEmail: email, validityDays: days }, { ok: true, id, name: `${name}.${env.ROOT_DOMAIN}` });
  }

  const domainAction = path.match(/^\/api\/admin\/subdomains\/([^/]+)\/action$/);
  if (request.method === 'POST' && domainAction) {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const id = decodeURIComponent(domainAction[1]);
    const domain = await env.DB.prepare("SELECT * FROM subdomains WHERE id = ? AND status <> 'deleted' LIMIT 1").bind(id).first<StoredSubdomain>();
    if (!domain) throw new HttpError(404, 'Subdomain not found.');
    const body = await readJson(request);
    const action = body.action;
    if (action === 'suspend' || action === 'delete') {
      await deleteAllDomainDns(env, id);
      if (action === 'suspend') {
        await env.DB.prepare("UPDATE subdomains SET status = 'suspended', mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(id).run();
      } else {
        await env.DB.prepare("UPDATE subdomains SET status = 'deleted', mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(id).run();
      }
    } else if (action === 'restore') {
      if (domain.status !== 'suspended') throw new HttpError(409, 'Only suspended subdomains can be restored.');
      const expiryValue = domain.expires_at ? new Date(domain.expires_at.includes('T') ? domain.expires_at : `${domain.expires_at.replace(' ', 'T')}Z`).getTime() : 0;
      const nextStatus = expiryValue > Date.now() ? 'active' : 'expired';
      await env.DB.prepare('UPDATE subdomains SET status = ?, mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?').bind(nextStatus, id).run();
    } else if (action === 'extend') {
      const days = Number(body.days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) throw new HttpError(400, 'Extension must be 1 to 3,650 days.');
      if (domain.status === 'suspended' || domain.status === 'deleted' || domain.status === 'pending_payment') throw new HttpError(409, 'This subdomain cannot be extended in its current state.');
      await env.DB.prepare(
        `UPDATE subdomains SET status = 'active',
         expires_at = CASE WHEN expires_at IS NOT NULL AND datetime(expires_at) > datetime('now') THEN datetime(expires_at, '+' || ? || ' days') ELSE datetime('now', '+' || ? || ' days') END,
         grace_until = NULL, dns_removed_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).bind(days, days, id).run();
    } else {
      throw new HttpError(400, 'Unknown subdomain action.');
    }
    return auditAndReply(env, admin, `subdomain.${String(action)}`, 'subdomain', id, { name: domain.name, days: body.days || null }, { ok: true });
  }

  if (request.method === 'GET' && path === '/api/admin/payments') {
    const search = (url.searchParams.get('q') || '').trim().slice(0, 100);
    const pattern = `%${escapeLike(search)}%`;
    const result = await env.DB.prepare(
      `SELECT p.*, s.name AS subdomain_name, u.email AS user_email
       FROM payments p JOIN subdomains s ON s.id = p.subdomain_id JOIN users u ON u.uid = p.user_uid
       WHERE (? = '' OR p.order_id LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR u.email LIKE ? ESCAPE '\\' COLLATE NOCASE)
       ORDER BY p.created_at DESC LIMIT 100`,
    ).bind(search, pattern, pattern, pattern).all();
    return json({ payments: result.results || [] });
  }

  const paymentVerify = path.match(/^\/api\/admin\/payments\/([^/]+)\/verify$/);
  if (request.method === 'POST' && paymentVerify) {
    await enforceRateLimit(request, env, 'admin-action', 30, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const id = decodeURIComponent(paymentVerify[1]);
    const payment = await env.DB.prepare('SELECT order_id FROM payments WHERE id = ? LIMIT 1').bind(id).first<{ order_id: string }>();
    if (!payment) throw new HttpError(404, 'Payment not found.');
    const result = await confirmAndApplyPayment(env, payment.order_id);
    return auditAndReply(env, admin, 'payment.verify', 'payment', id, { status: result.status }, { ok: true, status: result.status });
  }

  const refundNote = path.match(/^\/api\/admin\/payments\/([^/]+)\/refund-note$/);
  if (request.method === 'POST' && refundNote) {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const id = decodeURIComponent(refundNote[1]);
    const body = await readJson(request);
    const note = asString(body.note, 1000);
    await env.DB.prepare('UPDATE payments SET refund_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').bind(note, id).run();
    return auditAndReply(env, admin, 'payment.refund_note', 'payment', id, { noteLength: note.length }, { ok: true });
  }

  if (request.method === 'GET' && path === '/api/admin/reports') {
    const status = url.searchParams.get('status') || '';
    const allowed = ['open', 'reviewed', 'actioned', 'closed'];
    const rows = await env.DB.prepare(
      `SELECT * FROM abuse_reports WHERE (? = '' OR status = ?) ORDER BY created_at DESC LIMIT 100`,
    ).bind(allowed.includes(status) ? status : '', allowed.includes(status) ? status : '').all();
    return json({ reports: rows.results || [] });
  }

  const reportAction = path.match(/^\/api\/admin\/reports\/([^/]+)\/action$/);
  if (request.method === 'POST' && reportAction) {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const reportId = decodeURIComponent(reportAction[1]);
    const body = await readJson(request);
    const action = body.action;
    const report = await env.DB.prepare('SELECT * FROM abuse_reports WHERE id = ? LIMIT 1').bind(reportId).first<{ id: string; subdomain_name: string; status: string }>();
    if (!report) throw new HttpError(404, 'Report not found.');
    let nextStatus = 'reviewed';
    if (action === 'suspend') {
      const domain = await env.DB.prepare("SELECT * FROM subdomains WHERE name = ? COLLATE NOCASE AND status <> 'deleted' LIMIT 1")
        .bind(report.subdomain_name).first<StoredSubdomain>();
      if (domain) {
        await deleteAllDomainDns(env, domain.id);
        await env.DB.prepare("UPDATE subdomains SET status = 'suspended', mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(domain.id).run();
      }
      nextStatus = 'actioned';
    } else if (action === 'close') nextStatus = 'closed';
    else if (action === 'review') nextStatus = 'reviewed';
    else throw new HttpError(400, 'Unknown abuse report action.');
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : null;
    await env.DB.prepare('UPDATE abuse_reports SET status = ?, admin_notes = COALESCE(?, admin_notes), updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(nextStatus, notes, reportId).run();
    return auditAndReply(env, admin, `abuse.${String(action)}`, 'abuse_report', reportId, { name: report.subdomain_name }, { ok: true, status: nextStatus });
  }

  if (request.method === 'GET' && path === '/api/admin/settings') {
    return json(await getAdminSettings(env));
  }

  if (request.method === 'PUT' && path === '/api/admin/settings') {
    await enforceRateLimit(request, env, 'admin-action', 20, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const body = await readJson(request);
    const changed: string[] = [];
    if (body.siteName !== undefined) {
      const siteName = asString(body.siteName, 40);
      await putSetting(env, 'site_name', siteName);
      changed.push('siteName');
    }
    if (body.priceRupees !== undefined) {
      const paise = amountToPaise(body.priceRupees);
      if (paise < 100 || paise > 1000000) throw new HttpError(400, 'Price must be between ₹1 and ₹10,000.');
      await putSetting(env, 'price_paise', String(paise));
      changed.push('priceRupees');
    }
    if (body.validityDays !== undefined) {
      const days = Number(body.validityDays);
      if (!Number.isInteger(days) || days < 30 || days > 3650) throw new HttpError(400, 'Validity must be between 30 and 3,650 days.');
      await putSetting(env, 'validity_days', String(days));
      changed.push('validityDays');
    }
    if (body.maxRecords !== undefined) {
      const maxRecords = Number(body.maxRecords);
      if (!Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 50) throw new HttpError(400, 'Record limit must be from 1 to 50.');
      await putSetting(env, 'max_records', String(maxRecords));
      changed.push('maxRecords');
    }
    const parseLines = (value: unknown, type: 'names' | 'words'): string[] => {
      if (typeof value !== 'string' && !Array.isArray(value)) throw new HttpError(400, 'Enter a list of names or words.');
      const items = (Array.isArray(value) ? value : String(value).split(/[\n,]/)).map((item) => String(item).trim().toLowerCase()).filter(Boolean);
      if (items.length > 500) throw new HttpError(400, 'The list can contain at most 500 entries.');
      return [...new Set(items.map((item) => {
        if (type === 'names') return normalizeName(item);
        if (item.length > 40 || !/^[a-z0-9-]+$/.test(item)) throw new HttpError(400, 'Offensive-word entries may use letters, numbers, and hyphens.');
        return item;
      }))];
    };
    if (body.reservedNames !== undefined) {
      await putSetting(env, 'reserved_names', JSON.stringify(parseLines(body.reservedNames, 'names')));
      changed.push('reservedNames');
    }
    if (body.offensiveWords !== undefined) {
      await putSetting(env, 'offensive_words', JSON.stringify(parseLines(body.offensiveWords, 'words')));
      changed.push('offensiveWords');
    }
    if (body.logoUrl !== undefined) {
      const value = body.logoUrl === '' ? '' : safeUrl(body.logoUrl, ['ibb.co', 'imgbb.com']);
      await putSetting(env, 'logo_url', value);
      changed.push('logoUrl');
    }
    if (body.announcementText !== undefined) {
      const text = typeof body.announcementText === 'string' ? body.announcementText.trim().slice(0, 240) : '';
      await putSetting(env, 'announcement_text', text);
      changed.push('announcementText');
    }
    if (body.announcementImageUrl !== undefined) {
      const value = body.announcementImageUrl === '' ? '' : safeUrl(body.announcementImageUrl, ['ibb.co', 'imgbb.com']);
      await putSetting(env, 'announcement_image_url', value);
      changed.push('announcementImageUrl');
    }
    if (body.zapupiKey !== undefined && body.zapupiKey !== '') {
      const value = asString(body.zapupiKey, 200);
      if (value.length < 10) throw new HttpError(400, 'That ZapUPI key looks too short.');
      await putSetting(env, 'zapupi_key', value, true);
      changed.push('zapupiKey');
    }
    if (body.imgbbApiKey !== undefined && body.imgbbApiKey !== '') {
      const value = asString(body.imgbbApiKey, 200);
      if (value.length < 10) throw new HttpError(400, 'That imgbb key looks too short.');
      await putSetting(env, 'imgbb_api_key', value, true);
      changed.push('imgbbApiKey');
    }
    return auditAndReply(env, admin, 'settings.update', 'settings', null, { changed }, await getAdminSettings(env));
  }

  if (request.method === 'POST' && path === '/api/admin/upload-image') {
    await enforceRateLimit(request, env, 'admin-upload', 30, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const form = await parseMultipart(request);
    const file = form.get('file');
    const purpose = String(form.get('purpose') || 'image');
    if (!(file instanceof File)) throw new HttpError(400, 'Choose an image to upload.');
    if (!['logo', 'banner', 'guide'].includes(purpose)) throw new HttpError(400, 'Invalid image purpose.');
    const imageUrl = await uploadToImgbb(env, file);
    let screenshotId: string | null = null;
    if (purpose === 'guide' && form.get('provider') && form.get('label')) {
      const provider = String(form.get('provider'));
      if (!['vercel', 'netlify', 'hostinger', 'infinityfree'].includes(provider)) throw new HttpError(400, 'Choose a supported guide provider.');
      const label = asString(form.get('label'), 100);
      screenshotId = newId();
      await env.DB.prepare('INSERT INTO guide_screenshots(id, provider, label, image_url, position) VALUES (?, ?, ?, ?, 0)')
        .bind(screenshotId, provider, label, imageUrl).run();
      await logAdminAction(env, admin.uid, 'guide_screenshot.add', 'guide_screenshot', screenshotId, { provider, label });
    } else {
      await logAdminAction(env, admin.uid, 'image.upload', 'image', purpose, { purpose, fileType: file.type, size: file.size });
    }
    return json({ ok: true, imageUrl, screenshotId });
  }

  if (request.method === 'POST' && path === '/api/admin/guide-screenshots') {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const body = await readJson(request);
    const provider = body.provider;
    if (!['vercel', 'netlify', 'hostinger', 'infinityfree'].includes(String(provider))) throw new HttpError(400, 'Choose a supported guide provider.');
    const label = asString(body.label, 100);
    const imageUrl = safeUrl(body.imageUrl, ['ibb.co', 'imgbb.com']);
    const id = newId();
    await env.DB.prepare('INSERT INTO guide_screenshots(id, provider, label, image_url, position) VALUES (?, ?, ?, ?, ?)')
      .bind(id, provider, label, imageUrl, Math.max(0, Math.min(100, Number(body.position) || 0))).run();
    return auditAndReply(env, admin, 'guide_screenshot.add', 'guide_screenshot', id, { provider, label }, { ok: true, id });
  }

  const screenshotDelete = path.match(/^\/api\/admin\/guide-screenshots\/([^/]+)$/);
  if (request.method === 'DELETE' && screenshotDelete) {
    await enforceRateLimit(request, env, 'admin-action', 40, 3600, admin.uid);
    await requireTurnstile(request, env, 'admin');
    const id = decodeURIComponent(screenshotDelete[1]);
    await env.DB.prepare('DELETE FROM guide_screenshots WHERE id = ?').bind(id).run();
    return auditAndReply(env, admin, 'guide_screenshot.delete', 'guide_screenshot', id, {}, { ok: true });
  }

  if (request.method === 'GET' && path === '/api/admin/activity') {
    const result = await env.DB.prepare('SELECT * FROM admin_activity ORDER BY created_at DESC LIMIT 100').all();
    return json({ activity: result.results || [] });
  }

  return fail(404, 'Admin endpoint not found.', 'not_found');
}

export async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (request.method === 'GET' && path === '/api/health') return json({ ok: true, service: 'free-lelo' });
    if (request.method === 'GET' && path === '/api/public/config') return json(await getPublicSettings(env));
    if (request.method === 'GET' && path === '/api/guides/screenshots') return publicGuideScreenshots(env);

    // The ZapUPI webhook is unauthenticated by design. Its order ID is only a hint;
    // the server confirms every state via ZapUPI's order-status API with the saved secret.
    if (request.method === 'POST' && path === '/api/payments/webhook') {
      await confirmWebhookHint(env, request);
      return json({ status: 'ok' }, 200);
    }

    if (request.method === 'POST' && path === '/api/auth/session') {
      await enforceRateLimit(request, env, 'login', 10, 3600);
      await requireTurnstile(request, env, 'login');
      const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
      const principal = await verifyFirebaseToken(token, env);
      await env.DB.prepare(
        `INSERT INTO users(uid, email, display_name, photo_url, last_login_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(uid) DO UPDATE SET email = excluded.email, display_name = excluded.display_name,
           photo_url = excluded.photo_url, last_login_at = CURRENT_TIMESTAMP`,
      ).bind(principal.uid, principal.email, principal.displayName, principal.photoUrl).run();
      return json({ ok: true, user: { uid: principal.uid, email: principal.email, displayName: principal.displayName, isAdmin: principal.isAdmin } });
    }

    if (request.method === 'POST' && path === '/api/search') {
      await enforceRateLimit(request, env, 'search', 20, 60);
      await requireTurnstile(request, env, 'search');
      const body = await readJson(request);
      const name = await validateNamePolicy(env, body.name);
      const available = await nameIsAvailable(env, name);
      const settings = await getPublicSettings(env);
      return json({ name, domain: `${name}.${settings.rootDomain}`, available, pricePaise: settings.pricePaise, validityDays: settings.validityDays });
    }

    if (request.method === 'POST' && path === '/api/report') {
      await enforceRateLimit(request, env, 'report', 4, 3600);
      await requireTurnstile(request, env, 'report');
      const form = await parseMultipart(request);
      const rawName = String(form.get('subdomain') || '').trim().toLowerCase();
      const root = (env.ROOT_DOMAIN || 'lf1.in').toLowerCase();
      const label = rawName.endsWith(`.${root}`) ? rawName.slice(0, -(root.length + 1)) : rawName;
      const name = normalizeName(label);
      const category = String(form.get('category') || 'other');
      const categories = ['phishing', 'malware', 'spam', 'adult', 'illegal', 'other'];
      if (!categories.includes(category)) throw new HttpError(400, 'Choose a report category.');
      const description = asString(form.get('description'), 3000);
      if (description.length < 20) throw new HttpError(400, 'Please provide at least 20 characters of detail.');
      const emailInput = String(form.get('email') || '').trim().toLowerCase();
      if (emailInput && !isValidEmail(emailInput)) throw new HttpError(400, 'Enter a valid contact email.');
      let screenshotUrl: string | null = null;
      const screenshot = form.get('screenshot');
      if (screenshot instanceof File && screenshot.size > 0) screenshotUrl = await uploadToImgbb(env, screenshot);
      const id = newId();
      await env.DB.prepare(
        `INSERT INTO abuse_reports(id, subdomain_name, category, description, contact_email, screenshot_url)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(id, name, category, description, emailInput || null, screenshotUrl).run();
      return json({ ok: true, id, message: 'Report received. Our team will review it.' }, 201);
    }

    if (path.startsWith('/api/admin/')) return await handleAdmin(request, env, path, url);

    if (request.method === 'GET' && path === '/api/me') {
      const principal = await requireUser(request, env);
      const row = await env.DB.prepare('SELECT uid, email, display_name, photo_url, created_at FROM users WHERE uid = ? LIMIT 1')
        .bind(principal.uid).first();
      return json({ user: { ...row, isAdmin: principal.isAdmin } });
    }

    if (request.method === 'GET' && path === '/api/subdomains') {
      const principal = await requireUser(request, env);
      const result = await env.DB.prepare("SELECT * FROM subdomains WHERE owner_uid = ? AND status <> 'deleted' ORDER BY created_at DESC LIMIT 100")
        .bind(principal.uid).all();
      return json({ subdomains: result.results || [] });
    }

    if (request.method === 'POST' && path === '/api/checkout') {
      const principal = await requireUser(request, env);
      await enforceRateLimit(request, env, 'payment', 5, 1800, principal.uid);
      await requireTurnstile(request, env, 'payment');
      const body = await readJson(request);
      const name = await validateNamePolicy(env, body.name);
      if (!await nameIsAvailable(env, name)) throw new HttpError(409, 'That subdomain was just claimed. Search for another name.');
      const order = await createPaymentOrder(env, { uid: principal.uid, name, type: 'purchase' });
      return json({ ok: true, orderId: order.orderId, paymentUrl: order.paymentUrl, amountPaise: order.amountPaise, domain: `${order.name}.${env.ROOT_DOMAIN}` }, 201);
    }

    const renewal = path.match(/^\/api\/subdomains\/([^/]+)\/renew$/);
    if (request.method === 'POST' && renewal) {
      const principal = await requireUser(request, env);
      await enforceRateLimit(request, env, 'payment', 5, 1800, principal.uid);
      await requireTurnstile(request, env, 'payment');
      const id = decodeURIComponent(renewal[1]);
      const domain = await getOwnedSubdomain(env, id, principal.uid);
      const order = await createPaymentOrder(env, { uid: principal.uid, name: domain.name, type: 'renewal', subdomainId: domain.id });
      return json({ ok: true, orderId: order.orderId, paymentUrl: order.paymentUrl, amountPaise: order.amountPaise, domain: `${order.name}.${env.ROOT_DOMAIN}` }, 201);
    }

    const verifyPayment = path.match(/^\/api\/payments\/([^/]+)\/verify$/);
    if (request.method === 'POST' && verifyPayment) {
      const principal = await requireUser(request, env);
      await enforceRateLimit(request, env, 'payment-status', 10, 3600, principal.uid);
      await requireTurnstile(request, env, 'payment');
      const orderId = decodeURIComponent(verifyPayment[1]);
      const payment = await env.DB.prepare('SELECT order_id FROM payments WHERE order_id = ? AND user_uid = ? LIMIT 1')
        .bind(orderId, principal.uid).first<{ order_id: string }>();
      if (!payment) throw new HttpError(404, 'Payment not found.');
      const result = await confirmAndApplyPayment(env, orderId);
      return json({ ok: true, status: result.status });
    }

    const modeRoute = path.match(/^\/api\/subdomains\/([^/]+)\/mode$/);
    if (request.method === 'POST' && modeRoute) {
      const principal = await requireUser(request, env);
      await enforceRateLimit(request, env, 'dns', 30, 3600, principal.uid);
      await requireTurnstile(request, env, 'dns');
      const id = decodeURIComponent(modeRoute[1]);
      const domain = await getOwnedSubdomain(env, id, principal.uid);
      await ensureDomainCanManage(domain);
      const body = await readJson(request);
      if (body.mode !== 'records' && body.mode !== 'nameservers') throw new HttpError(400, 'Choose Records or Nameservers mode.');
      if (body.mode === 'records') {
        if (domain.mode === 'nameservers') await deleteAllDomainDns(env, domain.id);
        await env.DB.prepare("UPDATE subdomains SET mode = 'records', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_uid = ?")
          .bind(domain.id, principal.uid).run();
        const records = await env.DB.prepare('SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY type, host').bind(domain.id).all<StoredDnsRecord>();
        return json({ ok: true, mode: 'records', records: records.results || [] });
      }
      const nameservers = validateNameservers(body.nameservers, env.ROOT_DOMAIN || 'lf1.in');
      try {
        const records = await replaceNameservers(env, domain, nameservers, env.ROOT_DOMAIN || 'lf1.in');
        await env.DB.prepare("UPDATE subdomains SET mode = 'nameservers', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_uid = ?")
          .bind(domain.id, principal.uid).run();
        return json({ ok: true, mode: 'nameservers', records });
      } catch (error) {
        await env.DB.prepare('UPDATE subdomains SET mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?').bind(domain.id).run().catch(() => undefined);
        throw error;
      }
    }

    const dnsCollection = path.match(/^\/api\/subdomains\/([^/]+)\/dns$/);
    if (dnsCollection && (request.method === 'GET' || request.method === 'POST')) {
      const principal = await requireUser(request, env);
      const id = decodeURIComponent(dnsCollection[1]);
      const domain = await getOwnedSubdomain(env, id, principal.uid);
      if (request.method === 'GET') {
        const records = await env.DB.prepare('SELECT * FROM dns_records WHERE subdomain_id = ? ORDER BY type, host').bind(domain.id).all<StoredDnsRecord>();
        return json({ domain, records: records.results || [] });
      }
      await enforceRateLimit(request, env, 'dns', 30, 3600, principal.uid);
      await requireTurnstile(request, env, 'dns');
      await ensureDomainCanManage(domain);
      const body = await readJson(request);
      if (domain.mode === 'nameservers') throw new HttpError(409, 'This subdomain is in Nameserver mode. Switch modes first; switching removes the current entries.');
      const input = validateRecordInput(body.type, body.host, body.value);
      const record = await insertDnsRecord(env, domain, input.type, input.host, input.value);
      await env.DB.prepare("UPDATE subdomains SET mode = 'records', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND mode IS NULL")
        .bind(domain.id).run();
      return json({ ok: true, record }, 201);
    }

    const dnsRecord = path.match(/^\/api\/subdomains\/([^/]+)\/dns\/([^/]+)$/);
    if (dnsRecord && ['PUT', 'DELETE'].includes(request.method)) {
      const principal = await requireUser(request, env);
      await enforceRateLimit(request, env, 'dns', 30, 3600, principal.uid);
      await requireTurnstile(request, env, 'dns');
      const domain = await getOwnedSubdomain(env, decodeURIComponent(dnsRecord[1]), principal.uid);
      await ensureDomainCanManage(domain);
      if (domain.mode === 'nameservers') throw new HttpError(409, 'Switch to Records mode before editing DNS records.');
      const recordId = decodeURIComponent(dnsRecord[2]);
      const record = await env.DB.prepare('SELECT * FROM dns_records WHERE id = ? AND subdomain_id = ? LIMIT 1')
        .bind(recordId, domain.id).first<StoredDnsRecord>();
      if (!record || record.type === 'NS') throw new HttpError(404, 'DNS record not found.');
      if (request.method === 'DELETE') {
        await deleteCloudflareRecord(env, record.cloudflare_record_id);
        await env.DB.prepare('DELETE FROM dns_records WHERE id = ? AND subdomain_id = ?').bind(recordId, domain.id).run();
        return json({ ok: true });
      }
      const body = await readJson(request);
      const input = validateRecordInput(body.type, body.host, body.value);
      const updated = await updateDnsRecord(env, domain, record, input.type, input.host, input.value);
      return json({ ok: true, record: updated });
    }

    const deleteDomain = path.match(/^\/api\/subdomains\/([^/]+)\/delete$/);
    if (request.method === 'POST' && deleteDomain) {
      const principal = await requireUser(request, env);
      await enforceRateLimit(request, env, 'dns', 10, 3600, principal.uid);
      await requireTurnstile(request, env, 'dns');
      const domain = await getOwnedSubdomain(env, decodeURIComponent(deleteDomain[1]), principal.uid);
      const body = await readJson(request);
      if (String(body.confirmName || '').toLowerCase() !== domain.name.toLowerCase()) throw new HttpError(400, 'Type the subdomain name to confirm deletion.');
      await deleteAllDomainDns(env, domain.id);
      await env.DB.prepare("UPDATE subdomains SET status = 'deleted', mode = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND owner_uid = ?")
        .bind(domain.id, principal.uid).run();
      return json({ ok: true });
    }

    return fail(404, 'API endpoint not found.', 'not_found');
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.message, error.code);
    if (error instanceof Error) {
      console.error('API request failed', error.message);
      return fail(500, 'Something went wrong. Please try again.', 'internal_error');
    }
    return fail(500, 'Something went wrong. Please try again.', 'internal_error');
  }
}
