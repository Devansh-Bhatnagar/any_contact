import { PermissionsAndroid, Platform } from 'react-native';

/**
 * Lazy on-demand permissions helper:
 * Permissions (camera, microphone, location, contacts) are ONLY requested when
 * the user activates that feature — never all at once at launch.
 */
export async function requestCameraPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
  if (already) return true;
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
    title: 'Camera Permission',
    message: 'Allow camera access to scan visiting cards, shop boards, QR codes, or add contact photos.',
    buttonPositive: 'Allow',
    buttonNegative: 'Cancel',
  });
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestMicrophonePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  if (already) return true;
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
    title: 'Microphone Permission',
    message: 'Allow microphone access to save contacts by speaking the name and phone number.',
    buttonPositive: 'Allow',
    buttonNegative: 'Cancel',
  });
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  if (already) return true;
  const res = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    {
      title: 'Location Permission',
      message: 'Allow location access to pin a shop or business address to this contact.',
      buttonPositive: 'Allow',
      buttonNegative: 'Cancel',
    }
  );
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export async function checkReadContactsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CONTACTS);
}

export async function requestReadContactsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CONTACTS, {
    title: 'Read Phone Contacts',
    message: 'Allow access to import existing contacts from your phone without duplicates.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not Now',
  });
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestWriteContactsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.WRITE_CONTACTS);
  if (already) return true;
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_CONTACTS, {
    title: 'Save to Phone Contacts',
    message: 'Allow saving scanned contacts back to your phone contacts app as well.',
    buttonPositive: 'Allow',
    buttonNegative: 'No Thanks',
  });
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestLegacyStorageWritePermission(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) >= 29) return true;
  const perm = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE;
  const already = await PermissionsAndroid.check(perm);
  if (already) return true;
  const res = await PermissionsAndroid.request(perm, {
    title: 'Storage Permission',
    message: 'Allow saving the QR code image to your Pictures gallery.',
    buttonPositive: 'Allow',
    buttonNegative: 'Cancel',
  });
  return res === PermissionsAndroid.RESULTS.GRANTED;
}
