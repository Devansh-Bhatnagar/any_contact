import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  Platform,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Icon } from '../components/common/Icon';
import { useTheme } from '../hooks/useTheme';
import { borderRadius, shadows } from '../theme/spacing';
import {
  clearSyncSession,
  deleteSyncAccount,
  getStoredSyncSession,
  sendOtp,
  SyncUser,
  verifyOtp,
} from '../features/sync/api';
import { runSyncNow } from '../features/sync/syncEngine';
import {
  downloadTeluguPack,
  isOnWifi,
  isTeluguPackDownloaded,
} from '../features/ocr/tesseract';
import { normalizeToE164 } from '../features/parser/phoneUtils';
import { LocalDb } from '../db/localDb';

export const CloudBackupSyncScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const [user, setUser] = useState<SyncUser | null>(null);
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [teluguReady, setTeluguReady] = useState(false);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const loadState = async () => {
    const [session, pending, tel] = await Promise.all([
      getStoredSyncSession(),
      LocalDb.getPendingSyncContacts(200),
      isTeluguPackDownloaded(),
    ]);
    setUser(session.user);
    setPendingCount(pending.length);
    setTeluguReady(tel);
  };

  useEffect(() => {
    loadState();
  }, []);

  const handleSendOtp = async () => {
    const e164 = normalizeToE164(phone);
    if (!e164) {
      Alert.alert('Invalid Phone', 'Enter a valid 10-digit or +91 phone number.');
      return;
    }
    try {
      setBusy(true);
      await sendOtp(e164);
      setOtpSent(true);
      Alert.alert('OTP Sent', `Enter the 6-digit OTP sent to ${e164}.`);
    } catch (err: any) {
      Alert.alert('OTP Error', err?.message || 'Could not send OTP.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    const e164 = normalizeToE164(phone);
    if (!e164 || otp.trim().length !== 6) {
      Alert.alert('Invalid OTP', 'Enter the 6-digit OTP code.');
      return;
    }
    try {
      setBusy(true);
      const res = await verifyOtp(e164, otp.trim());
      setUser(res.user);
      setOtpSent(false);
      setOtp('');
      const syncRes = await runSyncNow();
      await loadState();
      Alert.alert(
        'Backup Connected',
        `Synced ${syncRes.pushed} uploaded, ${syncRes.pulled} restored from cloud.`
      );
    } catch (err: any) {
      Alert.alert('Verify Error', err?.message || 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    try {
      setBusy(true);
      const res = await runSyncNow();
      await loadState();
      if (res.status === 'synced') {
        Alert.alert(
          'Sync Complete',
          `Uploaded ${res.pushed} • Downloaded ${res.pulled} • Conflicts resolved ${res.conflictsResolved}`
        );
      } else if (res.status === 'unauthenticated') {
        Alert.alert('Sign In Required', 'Verify your phone number with OTP to back up.');
      } else {
        Alert.alert('Offline', 'No connection. Changes stay safely queued on your phone.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadTeluguPack = async () => {
    const wifi = await isOnWifi();
    const startDownload = async () => {
      try {
        setDownloadPct(0);
        await downloadTeluguPack((pct) => setDownloadPct(pct));
        setTeluguReady(true);
        setDownloadPct(null);
        Alert.alert('Ready', 'Telugu offline reading pack downloaded (~2.5 MB).');
      } catch (err: any) {
        setDownloadPct(null);
        Alert.alert('Download Failed', err?.message || 'Could not download Telugu pack.');
      }
    };

    if (!wifi) {
      Alert.alert(
        'Not on Wi-Fi',
        'Download Telugu reading pack (~2.5 MB) using mobile data?',
        [
          { text: 'Wait for Wi-Fi', style: 'cancel' },
          { text: 'Download Now', onPress: startDownload },
        ]
      );
    } else {
      startDownload();
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete My Account',
      'Your cloud backup will be soft-deleted immediately and permanently purged within 30 days. Local contacts remain unless cleared.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Account',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteSyncAccount();
              setUser(null);
              Alert.alert('Scheduled for Deletion', 'Account scheduled for purge within 30 days.');
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to delete account.');
            }
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View
        style={[
          styles.header,
          {
            paddingTop: topPadding + 8,
            backgroundColor: colors.surface,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Icon name="arrow-left" size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>
          Cloud Backup, Sync & OCR Packs
        </Text>
        <View style={{ width: 34 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View
          style={[
            styles.card,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Cloud Backup & Restore (OTP Login)
          </Text>
          {user ? (
            <>
              <Text style={[styles.signedInText, { color: colors.primary }]}>
                Signed in as {user.phone}
              </Text>
              <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                Pending local changes: {pendingCount}
              </Text>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                onPress={handleSyncNow}
                disabled={busy}
              >
                <Text style={styles.primaryBtnText}>
                  {busy ? 'Syncing...' : 'Sync & Restore Now'}
                </Text>
              </TouchableOpacity>
              <View style={styles.rowBtns}>
                <TouchableOpacity
                  style={[styles.secBtn, { backgroundColor: colors.surfaceVariant }]}
                  onPress={async () => {
                    await clearSyncSession();
                    setUser(null);
                  }}
                >
                  <Text style={[styles.secBtnText, { color: colors.text }]}>Log Out</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.dangerBtn,
                    { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.16)' : '#FEF2F2' },
                  ]}
                  onPress={handleDeleteAccount}
                >
                  <Text style={[styles.dangerText, { color: colors.error }]}>
                    Delete My Account
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                Log in with your phone number & OTP to back up contacts across phones. Pending items: {pendingCount}
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    borderColor: colors.border,
                    color: colors.text,
                    backgroundColor: colors.surfaceVariant,
                  },
                ]}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                placeholder="+91 98480 12345"
                placeholderTextColor={colors.textTertiary}
              />
              {otpSent ? (
                <TextInput
                  style={[
                    styles.input,
                    {
                      borderColor: colors.border,
                      color: colors.text,
                      backgroundColor: colors.surfaceVariant,
                    },
                  ]}
                  value={otp}
                  onChangeText={setOtp}
                  keyboardType="number-pad"
                  maxLength={6}
                  placeholder="Enter 6-digit OTP"
                  placeholderTextColor={colors.textTertiary}
                />
              ) : null}
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                onPress={otpSent ? handleVerifyOtp : handleSendOtp}
                disabled={busy}
              >
                <Text style={styles.primaryBtnText}>
                  {busy ? 'Please wait...' : otpSent ? 'Verify OTP & Sync' : 'Send OTP'}
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        <View
          style={[
            styles.card,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Free On-Device OCR Packs
          </Text>
          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
            Google ML Kit (English & Devanagari) is built in and free forever. Telugu script uses optional offline Tesseract data (~2.5 MB).
          </Text>
          <View style={styles.packRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.packTitle, { color: colors.text }]}>
                Telugu Reading Pack (tel)
              </Text>
              <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                {teluguReady
                  ? 'Downloaded & ready offline'
                  : downloadPct !== null
                  ? `Downloading... ${downloadPct}%`
                  : 'Not downloaded yet'}
              </Text>
            </View>
            {!teluguReady ? (
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                onPress={handleDownloadTeluguPack}
                disabled={downloadPct !== null}
              >
                <Text style={styles.smallBtnText}>Download</Text>
              </TouchableOpacity>
            ) : (
              <Icon name="check-circle" size={22} color={colors.success} />
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 16.5, fontWeight: '800' },
  scrollContent: { padding: 16, gap: 14 },
  card: {
    borderRadius: borderRadius.lg,
    padding: 16,
    gap: 12,
    borderWidth: 1,
  },
  cardTitle: { fontSize: 15.5, fontWeight: '800' },
  signedInText: { fontSize: 15, fontWeight: '700' },
  metaText: { fontSize: 13, lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
  },
  primaryBtn: {
    paddingVertical: 14,
    borderRadius: borderRadius.md,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  rowBtns: { flexDirection: 'row', gap: 10 },
  secBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: borderRadius.md,
    alignItems: 'center',
  },
  secBtnText: { fontWeight: '700', fontSize: 13.5 },
  dangerBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: borderRadius.md,
    alignItems: 'center',
  },
  dangerText: { fontWeight: '700', fontSize: 13.5 },
  packRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  packTitle: { fontSize: 14.5, fontWeight: '700' },
  smallBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  smallBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
});
