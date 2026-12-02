import { API_BASE_URL } from '../../services/api/apiConfig';
import { LocalDb } from '../../db/localDb';
import { ScannedContact } from '../contacts/types';

const V1_BASE = `${API_BASE_URL.replace(/\/+$/, '')}/v1`;
const SECURE_ACCESS_TOKEN_KEY = 'v1_access_token';
const SECURE_REFRESH_TOKEN_KEY = 'v1_refresh_token';
const SECURE_DEVICE_ID_KEY = 'v1_device_id';
const SECURE_USER_KEY = 'v1_user_json';

export interface SyncUser {
  id: string;
  phone: string;
  name: string;
  language: 'te' | 'en';
  role: string;
}

export async function getOrCreateDeviceId(): Promise<string> {
  let id = await LocalDb.getSecureItem(SECURE_DEVICE_ID_KEY);
  if (!id) {
    id = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    await LocalDb.setSecureItem(SECURE_DEVICE_ID_KEY, id);
  }
  return id;
}

export async function getStoredSyncSession(): Promise<{
  accessToken: string | null;
  refreshToken: string | null;
  user: SyncUser | null;
}> {
  const [accessToken, refreshToken, userJson] = await Promise.all([
    LocalDb.getSecureItem(SECURE_ACCESS_TOKEN_KEY),
    LocalDb.getSecureItem(SECURE_REFRESH_TOKEN_KEY),
    LocalDb.getSecureItem(SECURE_USER_KEY),
  ]);
  return {
    accessToken,
    refreshToken,
    user: userJson ? JSON.parse(userJson) : null,
  };
}

async function v1Fetch<T>(
  path: string,
  options: RequestInit = {},
  retryOnExpired = true
): Promise<T> {
  const accessToken = await LocalDb.getSecureItem(SECURE_ACCESS_TOKEN_KEY);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...(options.headers as Record<string, string>),
  };

  const resp = await fetch(`${V1_BASE}${path}`, { ...options, headers });
  const json: any = await resp.json().catch(() => null);

  if (resp.status === 401 && retryOnExpired) {
    const refreshed = await refreshSyncTokens();
    if (refreshed) {
      return v1Fetch<T>(path, options, false);
    }
  }

  if (!resp.ok || !json?.ok) {
    const err: any = new Error(json?.error?.message || `Request failed (${resp.status})`);
    err.status = resp.status;
    err.code = json?.error?.code;
    throw err;
  }

  return json.data as T;
}

export async function sendOtp(phoneE164: string): Promise<{ expiresIn: number }> {
  return v1Fetch('/auth/otp/send', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneE164 }),
  }, false);
}

export async function verifyOtp(
  phoneE164: string,
  otp: string
): Promise<{ accessToken: string; refreshToken: string; user: SyncUser }> {
  const deviceId = await getOrCreateDeviceId();
  const data = await v1Fetch<{
    accessToken: string;
    refreshToken: string;
    user: SyncUser;
  }>(
    '/auth/otp/verify',
    {
      method: 'POST',
      body: JSON.stringify({ phone: phoneE164, otp, deviceId }),
    },
    false
  );

  await Promise.all([
    LocalDb.setSecureItem(SECURE_ACCESS_TOKEN_KEY, data.accessToken),
    LocalDb.setSecureItem(SECURE_REFRESH_TOKEN_KEY, data.refreshToken),
    LocalDb.setSecureItem(SECURE_USER_KEY, JSON.stringify(data.user)),
  ]);

  return data;
}

export async function refreshSyncTokens(): Promise<boolean> {
  const [refreshToken, deviceId] = await Promise.all([
    LocalDb.getSecureItem(SECURE_REFRESH_TOKEN_KEY),
    getOrCreateDeviceId(),
  ]);
  if (!refreshToken) return false;

  try {
    const resp = await fetch(`${V1_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refreshToken, deviceId }),
    });
    const json: any = await resp.json().catch(() => null);
    if (!resp.ok || !json?.ok) {
      await clearSyncSession();
      return false;
    }
    await Promise.all([
      LocalDb.setSecureItem(SECURE_ACCESS_TOKEN_KEY, json.data.accessToken),
      LocalDb.setSecureItem(SECURE_REFRESH_TOKEN_KEY, json.data.refreshToken),
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function clearSyncSession(): Promise<void> {
  const refreshToken = await LocalDb.getSecureItem(SECURE_REFRESH_TOKEN_KEY);
  if (refreshToken) {
    fetch(`${V1_BASE}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
  await Promise.all([
    LocalDb.removeSecureItem(SECURE_ACCESS_TOKEN_KEY),
    LocalDb.removeSecureItem(SECURE_REFRESH_TOKEN_KEY),
    LocalDb.removeSecureItem(SECURE_USER_KEY),
  ]);
}

export async function deleteSyncAccount(): Promise<{ scheduledDeletion: string }> {
  const res = await v1Fetch<{ scheduledDeletion: string }>('/account', {
    method: 'DELETE',
  });
  await clearSyncSession();
  return res;
}

export async function pushContactChanges(
  changes: ScannedContact[]
): Promise<{
  accepted: string[];
  conflicts: Array<{ id: string; serverContact: ScannedContact }>;
  serverTime: string;
}> {
  const deviceId = await getOrCreateDeviceId();
  return v1Fetch('/contacts/sync', {
    method: 'POST',
    body: JSON.stringify({
      deviceId,
      changes: changes.map((c) => ({
        id: c.id,
        name: c.name || null,
        nameSource: c.nameSource,
        type: c.type,
        phones: c.phones,
        emails: c.emails,
        company: c.company || null,
        designation: c.designation || null,
        address: c.address || null,
        links: c.links,
        tags: c.tags,
        photoUrl: c.photoUrl && c.photoUrl.startsWith('http') ? c.photoUrl : null,
        source: c.source,
        ocrEngine: c.ocrEngine || 'none',
        notes: c.notes || null,
        version: c.version,
        updatedAt: c.updatedAt,
        deleted: c.deleted,
      })),
    }),
  });
}

export async function pullContactChanges(
  since?: string,
  cursor?: string | null
): Promise<{
  items: ScannedContact[];
  nextCursor: string | null;
  serverTime: string;
}> {
  const params = new URLSearchParams();
  if (since) params.set('since', since);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', '200');
  return v1Fetch(`/contacts/changes?${params.toString()}`, { method: 'GET' });
}

export async function uploadLocalPhotoIfNeeded(localUri: string): Promise<string | null> {
  if (!localUri || localUri.startsWith('http')) return localUri || null;
  try {
    const ticket = await v1Fetch<{
      uploadUrl: string;
      photoUrl: string;
    }>('/photos/upload-url', {
      method: 'POST',
      body: JSON.stringify({ contentType: 'image/jpeg' }),
    });

    const fileResp = await fetch(localUri);
    const blob = await fileResp.blob();
    if (blob.size > 300 * 1024) return null;

    const putResp = await fetch(ticket.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
    });
    if (!putResp.ok) return null;
    return ticket.photoUrl;
  } catch {
    return null;
  }
}
