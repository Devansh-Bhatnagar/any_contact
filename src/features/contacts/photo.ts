import { NativeModules, Platform } from 'react-native';

const { ScanContactsModule } = NativeModules;

export interface CompressedPhotoResult {
  uri: string;
  filePath: string;
  sizeBytes: number;
  mimeType: string;
}

export async function pickPhotoFromGallery(): Promise<string | null> {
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

export async function captureProfilePhotoWithCamera(): Promise<string | null> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.capturePhotoWithSystemCamera) {
    return null;
  }
  try {
    const res = await ScanContactsModule.capturePhotoWithSystemCamera();
    return res?.uri || null;
  } catch (err: any) {
    if (err?.code === 'CANCELLED') return null;
    throw err;
  }
}

/**
 * Compresses photo to <= 200 KB JPEG and caches it locally in filesDir/contact_photos/.
 */
export async function compressAndCachePhoto(
  imageUri: string
): Promise<CompressedPhotoResult> {
  if (Platform.OS !== 'android' || !ScanContactsModule?.compressAndCacheProfilePhoto) {
    return {
      uri: imageUri,
      filePath: imageUri,
      sizeBytes: 0,
      mimeType: 'image/jpeg',
    };
  }
  return await ScanContactsModule.compressAndCacheProfilePhoto(imageUri);
}
