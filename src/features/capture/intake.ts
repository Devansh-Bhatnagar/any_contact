import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

const { ScanContactsModule, PlatformBridgeModule, VoiceRecognition } = NativeModules;

export interface ScannerCaptureResult {
  resultType: 'image' | 'qr' | 'gallery';
  uri?: string;
  qrValue?: string;
  isDark?: boolean;
  isBlurry?: boolean;
}

export interface ImportedFileResult {
  name: string;
  mimeType: string;
  size: number;
  base64: string;
  text?: string;
}

export interface IntakePayload {
  kind: 'text' | 'image' | 'file' | 'link' | 'nfc';
  text?: string;
  uri?: string;
  name?: string;
  mimeType?: string;
  base64?: string;
  scheme?: string;
  url?: string;
}

export async function openNativeScanner(mode: 'card' | 'qr'): Promise<ScannerCaptureResult | null> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.openScanner) {
    throw new Error('Scanner is only supported on Android');
  }
  try {
    return await ScanContactsModule.openScanner(mode);
  } catch (err: any) {
    if (err?.code === 'CANCELLED') return null;
    throw err;
  }
}

export async function pickCardImageFromGallery(): Promise<string | null> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.pickImageFromGallery) {
    return null;
  }
  try {
    const res = await ScanContactsModule.pickImageFromGallery();
    return res?.uri || null;
  } catch (err: any) {
    if (err?.code === 'CANCELLED') return null;
    throw err;
  }
}

export async function startVoiceSpeechInput(
  locale: 'en-IN' | 'te-IN' | 'hi-IN' | 'en-US' = 'en-IN',
  prompt = 'Say name and number, e.g. "Ramu, number 98480 12345"'
): Promise<string | null> {
  if (Platform.OS !== 'android') return null;
  try {
    if (VoiceRecognition?.startSpeechRecognitionWithLocale) {
      return await VoiceRecognition.startSpeechRecognitionWithLocale(prompt, locale);
    }
    if (VoiceRecognition?.startSpeechRecognition) {
      return await VoiceRecognition.startSpeechRecognition(prompt);
    }
    return null;
  } catch (err: any) {
    if (err?.code === 'CANCELLED') return null;
    throw err;
  }
}

export async function pickContactImportFile(): Promise<ImportedFileResult | null> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.pickImportFile) {
    return null;
  }
  try {
    return await ScanContactsModule.pickImportFile([
      'text/vcard',
      'text/x-vcard',
      'text/csv',
      'text/comma-separated-values',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      '*/*',
    ]);
  } catch (err: any) {
    if (err?.code === 'CANCELLED') return null;
    throw err;
  }
}

export async function captureShopLocation(): Promise<{
  lat: number;
  lng: number;
  address: string;
}> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.getCurrentLocationAddress) {
    throw new Error('Location capture is only available on Android');
  }
  return await ScanContactsModule.getCurrentLocationAddress();
}

export async function getNfcStatus(): Promise<{ supported: boolean; enabled: boolean }> {
  if (Platform.OS !== 'android' || !PlatformBridgeModule?.getNfcStatus) {
    return { supported: false, enabled: false };
  }
  return await PlatformBridgeModule.getNfcStatus();
}

export async function enableNfcListener(): Promise<boolean> {
  if (Platform.OS !== 'android' || !PlatformBridgeModule?.enableNfcForegroundDispatch) {
    return false;
  }
  return await PlatformBridgeModule.enableNfcForegroundDispatch();
}

export async function disableNfcListener(): Promise<void> {
  if (Platform.OS === 'android' && PlatformBridgeModule?.disableNfcForegroundDispatch) {
    await PlatformBridgeModule.disableNfcForegroundDispatch().catch(() => undefined);
  }
}

export async function getInitialIntakePayload(): Promise<IntakePayload | null> {
  if (Platform.OS !== 'android' || !PlatformBridgeModule?.getInitialIntakePayload) {
    return null;
  }
  return await PlatformBridgeModule.getInitialIntakePayload();
}

export function subscribeToIntakePayloads(
  callback: (payload: IntakePayload) => void
): () => void {
  if (Platform.OS !== 'android' || !PlatformBridgeModule) {
    return () => {};
  }
  const emitter = new NativeEventEmitter(PlatformBridgeModule);
  const sub = emitter.addListener('onIntakePayload', (raw: any) => {
    callback(raw as IntakePayload);
  });
  return () => sub.remove();
}
