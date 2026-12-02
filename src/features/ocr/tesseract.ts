import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { OcrRawResult } from '../contacts/types';

const { ScanContactsModule } = NativeModules;

export async function isTeluguPackDownloaded(): Promise<boolean> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.isTeluguPackDownloaded) {
    return false;
  }
  return Boolean(await ScanContactsModule.isTeluguPackDownloaded());
}

export async function isOnWifi(): Promise<boolean> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.isOnWifi) {
    return false;
  }
  return Boolean(await ScanContactsModule.isOnWifi());
}

export async function downloadTeluguPack(
  onProgress?: (pct: number) => void,
  customUrl?: string
): Promise<{ downloaded: boolean; sizeBytes: number }> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.downloadTeluguPack) {
    throw new Error('Telugu pack download is only supported on Android');
  }
  const emitter = new NativeEventEmitter(ScanContactsModule);
  const sub = onProgress
    ? emitter.addListener('onTeluguPackProgress', (evt: any) => {
        if (typeof evt?.progress === 'number') {
          onProgress(evt.progress);
        }
      })
    : null;
  try {
    return await ScanContactsModule.downloadTeluguPack(customUrl || null);
  } finally {
    sub?.remove();
  }
}

export async function runTesseractOcr(
  imageUri: string,
  lang = 'tel'
): Promise<OcrRawResult & { needsLanguagePack?: boolean }> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.recognizeWithTesseract) {
    return {
      rawText: '',
      blocks: [],
      engine: 'tesseract',
      avgConfidence: 0,
      durationMs: 0,
      needsLanguagePack: false,
    };
  }
  const res = await ScanContactsModule.recognizeWithTesseract(imageUri, lang);
  return {
    rawText: String(res?.rawText || ''),
    blocks: [],
    engine: 'tesseract',
    avgConfidence: typeof res?.avgConfidence === 'number' ? res.avgConfidence : 0,
    durationMs: typeof res?.durationMs === 'number' ? res.durationMs : 0,
    needsLanguagePack: Boolean(res?.needsLanguagePack),
  };
}
