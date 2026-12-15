import type { Env, PublicSettings } from './types';
import { HttpError } from './security';

const SECRET_SETTING_KEYS = ['zapupi_key', 'imgbb_api_key'] as const;
export type SecretSettingKey = typeof SECRET_SETTING_KEYS[number];

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) throw new HttpError(503, 'SETTINGS_ENCRYPTION_KEY must be 32 bytes encoded as 64 hexadecimal characters.');
  const result = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) result[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return result;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  if (!env.SETTINGS_ENCRYPTION_KEY) throw new HttpError(503, 'Encrypted settings are not configured yet.');
  return crypto.subtle.importKey('raw', hexToBytes(env.SETTINGS_ENCRYPTION_KEY) as unknown as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encrypt(value: string, env: Env): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as unknown as BufferSource }, await encryptionKey(env), new TextEncoder().encode(value) as unknown as BufferSource);
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(encrypted))}`;
}

async function decrypt(value: string, env: Env): Promise<string> {
  const [version, ivEncoded, dataEncoded] = value.split(':');
  if (version !== 'v1' || !ivEncoded || !dataEncoded) throw new HttpError(500, 'Encrypted setting has an unsupported format.');
  try {
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(ivEncoded) as unknown as BufferSource }, await encryptionKey(env), base64ToBytes(dataEncoded) as unknown as BufferSource);
    return new TextDecoder().decode(clear);
  } catch {
    throw new HttpError(500, 'Unable to decrypt the saved server setting. Check SETTINGS_ENCRYPTION_KEY.');
  }
}

export async function getSetting(env: Env, key: string, fallback = ''): Promise<string> {
  const row = await env.DB.prepare('SELECT value, is_encrypted FROM settings WHERE key = ? LIMIT 1').bind(key).first<{ value: string; is_encrypted: number }>();
  if (!row) return fallback;
  return row.is_encrypted ? decrypt(row.value, env) : row.value;
}

export async function putSetting(env: Env, key: string, value: string, secret = false): Promise<void> {
  const stored = secret ? await encrypt(value, env) : value;
  await env.DB.prepare(
    `INSERT INTO settings(key, value, is_encrypted, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_encrypted = excluded.is_encrypted, updated_at = CURRENT_TIMESTAMP`,
  ).bind(key, stored, secret ? 1 : 0).run();
}

export async function getSecret(env: Env, key: SecretSettingKey): Promise<string> {
  return getSetting(env, key, '');
}

export async function getPublicSettings(env: Env): Promise<PublicSettings> {
  const rows = await env.DB.prepare(
    `SELECT key, value FROM settings WHERE key IN
     ('site_name', 'price_paise', 'validity_days', 'logo_url', 'announcement_text', 'announcement_image_url')`,
  ).all<{ key: string; value: string }>();
  const values = Object.fromEntries((rows.results || []).map((row) => [row.key, row.value]));
  return {
    siteName: values.site_name || 'Free Lelo',
    pricePaise: Math.max(100, Number(values.price_paise) || 1400),
    validityDays: Math.max(30, Number(values.validity_days) || 365),
    logoUrl: values.logo_url || '',
    announcementText: values.announcement_text || '',
    announcementImageUrl: values.announcement_image_url || '',
    rootDomain: env.ROOT_DOMAIN || 'lf1.in',
  };
}

export async function getAdminSettings(env: Env): Promise<Record<string, unknown>> {
  const publicSettings = await getPublicSettings(env);
  const [reservedNames, offensiveWords, maxRecords, zapupiKey, imgbbKey] = await Promise.all([
    getSetting(env, 'reserved_names', '[]'),
    getSetting(env, 'offensive_words', '[]'),
    getSetting(env, 'max_records', '20'),
    getSecret(env, 'zapupi_key'),
    getSecret(env, 'imgbb_api_key'),
  ]);
  const parseList = (value: string) => {
    try { const list = JSON.parse(value); return Array.isArray(list) ? list : []; } catch { return []; }
  };
  const mask = (value: string) => value ? `••••••••${value.slice(-4)}` : '';
  return {
    ...publicSettings,
    reservedNames: parseList(reservedNames),
    offensiveWords: parseList(offensiveWords),
    maxRecords: Math.max(1, Math.min(50, Number(maxRecords) || 20)),
    zapupiConfigured: !!zapupiKey,
    zapupiKeyMasked: mask(zapupiKey),
    imgbbConfigured: !!imgbbKey,
    imgbbKeyMasked: mask(imgbbKey),
  };
}

export async function getNameLists(env: Env): Promise<{ reserved: string[]; offensive: string[] }> {
  const [reserved, offensive] = await Promise.all([
    getSetting(env, 'reserved_names', '[]'),
    getSetting(env, 'offensive_words', '[]'),
  ]);
  const parse = (value: string) => {
    try { return (JSON.parse(value) as unknown[]).filter((item): item is string => typeof item === 'string').map((item) => item.toLowerCase()); }
    catch { return []; }
  };
  return { reserved: parse(reserved), offensive: parse(offensive) };
}

export async function logAdminAction(
  env: Env,
  adminUid: string,
  action: string,
  targetType: string,
  targetId: string | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO admin_activity(id, admin_uid, action, target_type, target_id, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), adminUid, action, targetType, targetId, JSON.stringify(details)).run();
}
