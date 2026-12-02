import { NativeModules, Platform } from 'react-native';
import { OcrRawResult } from '../contacts/types';

const { ScanContactsModule } = NativeModules;

export async function runMlKitOcr(imageUri: string): Promise<OcrRawResult> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.recognizeCardOcr) {
    throw new Error('On-device ML Kit OCR is only available on Android');
  }
  const res = await ScanContactsModule.recognizeCardOcr(imageUri);
  return {
    rawText: String(res?.rawText || ''),
    blocks: Array.isArray(res?.blocks) ? res.blocks : [],
    qrCodes: Array.isArray(res?.qrCodes) ? res.qrCodes : [],
    engine: 'mlkit',
    avgConfidence: typeof res?.avgConfidence === 'number' ? res.avgConfidence : 0,
    durationMs: typeof res?.durationMs === 'number' ? res.durationMs : 0,
    rotationApplied: res?.rotationApplied || 0,
    imageMetrics: res?.imageMetrics,
    detectedScripts: res?.detectedScripts,
  };
}
