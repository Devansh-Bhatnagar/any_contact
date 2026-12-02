import { NativeModules, Platform } from 'react-native';
import { API_BASE_URL } from '../../services/api/apiConfig';
import { OcrRawResult } from '../contacts/types';

const { ScanContactsModule } = NativeModules;

export type CloudProvider = 'google' | 'azure';

function v1BaseUrl(): string {
  // Derive /api/v1 from existing API_BASE_URL (which ends with /api)
  return `${API_BASE_URL.replace(/\/+$/, '')}/v1`;
}

export interface CloudReserveResult {
  allowed: boolean;
  token?: string;
  remaining?: number;
  quotaExhausted?: boolean;
  message?: string;
}

/**
 * Reserves 1 free-tier slot on the server (atomic Mongo/Postgres counter).
 * Never incurs paid usage; returns quotaExhausted=true on 429 OCR_QUOTA_EXHAUSTED.
 */
export async function reserveCloudOcr(
  provider: CloudProvider = 'google'
): Promise<CloudReserveResult> {
  const resp = await fetch(`${v1BaseUrl()}/ocr/cloud/reserve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ provider }),
  });

  const json: any = await resp.json().catch(() => null);
  if (resp.status === 429 || json?.error?.code === 'OCR_QUOTA_EXHAUSTED') {
    return {
      allowed: false,
      quotaExhausted: true,
      message:
        json?.error?.message ||
        'Free monthly cloud scan quota exhausted. Please type or speak the details.',
    };
  }
  if (!resp.ok || !json?.ok) {
    throw new Error(json?.error?.message || 'Cloud quota check failed');
  }
  return {
    allowed: true,
    token: json.data.token,
    remaining: json.data.remaining,
  };
}

/**
 * Runs cloud OCR ONLY after user consent AND valid server reservation token.
 */
export async function runCloudOcrWithConsent(
  imageUri: string,
  provider: CloudProvider = 'google'
): Promise<OcrRawResult & { quotaExhausted?: boolean }> {
  const startedAt = Date.now();
  const reservation = await reserveCloudOcr(provider);
  if (!reservation.allowed || !reservation.token) {
    return {
      rawText: '',
      blocks: [],
      engine: 'cloud',
      avgConfidence: 0,
      durationMs: Date.now() - startedAt,
      quotaExhausted: true,
    };
  }

  if (Platform.OS !== 'android' || !ScanContactsModule?.readImageBase64ForCloud) {
    throw new Error('Image read for cloud OCR is unavailable');
  }

  const imageBase64: string = await ScanContactsModule.readImageBase64ForCloud(imageUri);
  const resp = await fetch(`${v1BaseUrl()}/ocr/cloud/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      provider,
      token: reservation.token,
      imageBase64,
    }),
  });

  const json: any = await resp.json().catch(() => null);
  if (!resp.ok || !json?.ok) {
    throw new Error(json?.error?.message || 'Cloud OCR extraction failed');
  }

  return {
    rawText: String(json.data?.text || ''),
    blocks: [],
    engine: 'cloud',
    avgConfidence: 0.9,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Sends engine-only accuracy telemetry (no image data ever leaves phone).
 */
export async function logOcrTelemetry(payload: {
  engine: 'mlkit' | 'tesseract' | 'cloud' | 'none';
  success: boolean;
  durationMs?: number;
  scripts?: string;
}): Promise<void> {
  try {
    await fetch(`${v1BaseUrl()}/ocr/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Telemetry is best-effort and silent offline
  }
}
