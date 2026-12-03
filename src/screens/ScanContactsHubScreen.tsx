import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  Alert,
  Image,
  ActivityIndicator,
  Platform,
  StatusBar,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { Icon } from '../components/common/Icon';
import { useTheme } from '../hooks/useTheme';
import { borderRadius, shadows } from '../theme/spacing';
import {
  RecentlyReplacedRecord,
  ScannedContact,
} from '../features/contacts/types';
import { ScannedContactsRepository } from '../features/contacts/repository';
import {
  openNativeScanner,
  pickCardImageFromGallery,
  startVoiceSpeechInput,
} from '../features/capture/intake';
import {
  executeFreeOcrPipeline,
  runConsentedCloudOcrFallback,
} from '../features/ocr/ocrRouter';
import { downloadTeluguPack } from '../features/ocr/tesseract';
import { parseContactInput } from '../features/parser/contactParser';
import {
  requestCameraPermission,
  requestMicrophonePermission,
} from '../features/permissions/permissions';
import { getTranslations } from '../i18n';
import { formatPhoneForDisplay } from '../features/parser/phoneUtils';

export const ScanContactsHubScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const t = getTranslations('en');

  const [contacts, setContacts] = useState<ScannedContact[]>([]);
  const [recentlyReplaced, setRecentlyReplaced] = useState<RecentlyReplacedRecord[]>([]);
  const [filter, setFilter] = useState<'all' | 'personal' | 'business' | 'replaced'>('all');
  const [photoGridMode, setPhotoGridMode] = useState(false);
  const [search, setSearch] = useState('');
  const [showBackupBanner, setShowBackupBanner] = useState(false);
  const [processingLabel, setProcessingLabel] = useState<string | null>(null);
  const [scanFailureCount, setScanFailureCount] = useState(0);

  const loadContacts = useCallback(async () => {
    const [list, replaced, banner] = await Promise.all([
      ScannedContactsRepository.listAll(),
      ScannedContactsRepository.getRecentlyReplaced(),
      ScannedContactsRepository.shouldShowConnectBackupBanner(),
    ]);
    setContacts(list);
    setRecentlyReplaced(replaced);
    setShowBackupBanner(banner);
  }, []);

  useEffect(() => {
    if (isFocused) {
      loadContacts();
    }
  }, [isFocused, loadContacts]);

  const processCardImageUri = async (
    imageUri: string,
    source: 'camera' | 'gallery'
  ) => {
    setProcessingLabel('Reading card with on-device ML Kit OCR...');
    try {
      const outcome = await executeFreeOcrPipeline(imageUri, source);

      if (outcome.needsRetryTip && !outcome.draft.phones.length && !outcome.draft.name) {
        const nextFail = scanFailureCount + 1;
        setScanFailureCount(nextFail);
        if (nextFail >= 2) {
          Alert.alert(
            'Scan Unclear',
            'Still hard to read. Try Voice or Typing instead!',
            [
              { text: 'Use Voice', onPress: handleVoiceCapture },
              {
                text: 'Type Manually',
                onPress: () => navigation.navigate('ReviewScannedContact', { draft: outcome.draft }),
              },
            ]
          );
          return;
        }
        Alert.alert(
          outcome.needsRetryTip === 'dark' ? 'More Light Needed' : 'Hold Steady',
          outcome.needsRetryTip === 'dark' ? t.ocr.darkTip : t.ocr.blurryTip,
          [
            { text: 'Retry Scan', onPress: handleCameraScan },
            {
              text: 'Edit Anyway',
              onPress: () =>
                navigation.navigate('ReviewScannedContact', {
                  draft: outcome.draft,
                  scannedImageUri: imageUri,
                }),
            },
          ]
        );
        return;
      }

      setScanFailureCount(0);

      if (outcome.needsTeluguPackPrompt) {
        Alert.alert(t.ocr.teluguPromptTitle, t.ocr.teluguPromptBody, [
          {
            text: 'Use Voice / Type',
            style: 'cancel',
            onPress: () =>
              navigation.navigate('ReviewScannedContact', {
                draft: outcome.draft,
                scannedImageUri: imageUri,
              }),
          },
          {
            text: 'Download (~2.5 MB)',
            onPress: async () => {
              try {
                setProcessingLabel('Downloading Telugu OCR pack...');
                await downloadTeluguPack();
                const retried = await executeFreeOcrPipeline(imageUri, source);
                navigation.navigate('ReviewScannedContact', {
                  draft: retried.draft,
                  scannedImageUri: imageUri,
                });
              } catch {
                navigation.navigate('ReviewScannedContact', {
                  draft: outcome.draft,
                  scannedImageUri: imageUri,
                });
              } finally {
                setProcessingLabel(null);
              }
            },
          },
        ]);
        return;
      }

      if (outcome.offerCloudFallback) {
        Alert.alert(t.ocr.cloudPromptTitle, t.ocr.cloudPromptBody, [
          {
            text: 'Type / Speak Instead',
            style: 'cancel',
            onPress: () =>
              navigation.navigate('ReviewScannedContact', {
                draft: outcome.draft,
                scannedImageUri: imageUri,
              }),
          },
          {
            text: 'Use Free Cloud Scan',
            onPress: async () => {
              try {
                setProcessingLabel('Checking free monthly quota...');
                const cloudOutcome = await runConsentedCloudOcrFallback(imageUri, source);
                if (cloudOutcome.quotaExhausted) {
                  Alert.alert(
                    'Monthly Limit Reached',
                    'Please type or speak the details. No paid fallback is ever used.'
                  );
                }
                navigation.navigate('ReviewScannedContact', {
                  draft: cloudOutcome.draft,
                  scannedImageUri: imageUri,
                });
              } catch (err: any) {
                Alert.alert('Cloud Scan Unavailable', err?.message || 'Please type or speak details.');
                navigation.navigate('ReviewScannedContact', {
                  draft: outcome.draft,
                  scannedImageUri: imageUri,
                });
              } finally {
                setProcessingLabel(null);
              }
            },
          },
        ]);
        return;
      }

      navigation.navigate('ReviewScannedContact', {
        draft: outcome.draft,
        scannedImageUri: imageUri,
      });
    } catch (err: any) {
      Alert.alert('OCR Error', err?.message || 'Could not read card.');
    } finally {
      setProcessingLabel(null);
    }
  };

  const handleCameraScan = async () => {
    const ok = await requestCameraPermission();
    if (!ok) {
      Alert.alert('Camera Permission', 'Allow camera permission to scan visiting cards.');
      return;
    }
    const res = await openNativeScanner('card');
    if (!res) return;
    if (res.resultType === 'gallery') {
      await handleGalleryScan();
      return;
    }
    if (res.resultType === 'qr' && res.qrValue) {
      const draft = parseContactInput(res.qrValue, 'qr');
      navigation.navigate('ReviewScannedContact', { draft });
      return;
    }
    if (res.uri) {
      await processCardImageUri(res.uri, 'camera');
    }
  };

  const handleGalleryScan = async () => {
    const uri = await pickCardImageFromGallery();
    if (!uri) return;
    await processCardImageUri(uri, 'gallery');
  };

  const handleQrScan = async () => {
    const ok = await requestCameraPermission();
    if (!ok) return;
    const res = await openNativeScanner('qr');
    if (!res) return;
    if (res.resultType === 'gallery') {
      await handleGalleryScan();
      return;
    }
    if (res.qrValue) {
      const draft = parseContactInput(res.qrValue, 'qr');
      navigation.navigate('ReviewScannedContact', { draft });
    } else if (res.uri) {
      await processCardImageUri(res.uri, 'camera');
    }
  };

  const captureWithVoiceLocale = async (locale: 'en-IN' | 'te-IN' | 'hi-IN') => {
    try {
      const spoken = await startVoiceSpeechInput(locale);
      if (spoken) {
        const draft = parseContactInput(spoken, 'voice');
        navigation.navigate('ReviewScannedContact', { draft });
      }
    } catch (err: any) {
      Alert.alert(
        'Voice Recognition Unavailable',
        err?.message || 'Speech recognition could not start on this device.'
      );
    }
  };

  const handleVoiceCapture = async () => {
    const ok = await requestMicrophonePermission();
    if (!ok) {
      Alert.alert('Microphone Permission', 'Allow microphone access to save contacts by voice.');
      return;
    }
    Alert.alert('Choose Voice Language', 'Speak like: "Ramu, number 98480 12345"', [
      {
        text: 'English (India)',
        onPress: () => captureWithVoiceLocale('en-IN'),
      },
      {
        text: 'తెలుగు (Telugu)',
        onPress: () => captureWithVoiceLocale('te-IN'),
      },
      {
        text: 'हिंदी (Hindi)',
        onPress: () => captureWithVoiceLocale('hi-IN'),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (filter === 'personal' && c.type !== 'personal') return false;
      if (filter === 'business' && c.type !== 'business') return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.company || '').toLowerCase().includes(q) ||
        c.phones.some((p) => p.number.includes(q))
      );
    });
  }, [contacts, filter, search]);

  const METHODS = [
    { key: 'camera', title: t.methods.camera, icon: 'camera', color: colors.primary, onPress: handleCameraScan },
    { key: 'voice', title: t.methods.voice, icon: 'mic', color: colors.success, onPress: handleVoiceCapture },
    { key: 'gallery', title: t.methods.gallery, icon: 'image', color: colors.directions, onPress: handleGalleryScan },
    {
      key: 'import',
      title: t.methods.import,
      icon: 'file-text',
      color: '#7C3AED',
      onPress: () => navigation.navigate('ImportContacts'),
    },
    { key: 'qr', title: t.methods.qr, icon: 'qr-code', color: colors.warning, onPress: handleQrScan },
    {
      key: 'links',
      title: t.methods.links,
      icon: 'globe',
      color: colors.primary,
      onPress: () => navigation.navigate('ImportContacts'),
    },
    {
      key: 'nfc',
      title: t.methods.nfc,
      icon: 'map-pin',
      color: colors.success,
      onPress: () => navigation.navigate('ImportContacts'),
    },
  ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* App-themed clean Header matching Contacts / Settings */}
      <View
        style={[
          styles.header,
          {
            paddingTop: topPadding + 10,
            backgroundColor: colors.surface,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        {navigation.canGoBack() ? (
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Icon name="arrow-left" size={22} color={colors.text} />
          </TouchableOpacity>
        ) : (
          <View style={[styles.headerLogoBadge, { backgroundColor: colors.primaryLight }]}>
            <Icon name="scan" size={18} color={colors.primary} strokeWidth={2.4} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: colors.text }]}>{t.appTitle}</Text>
          <Text style={[styles.headerSub, { color: colors.textSecondary }]} numberOfLines={1}>
            {t.subtitle}
          </Text>
        </View>
      </View>

      {processingLabel ? (
        <View style={[styles.processingBar, { backgroundColor: colors.primary }]}>
          <ActivityIndicator size="small" color="#FFFFFF" />
          <Text style={styles.processingText}>{processingLabel}</Text>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {showBackupBanner ? (
          <TouchableOpacity
            style={[
              styles.backupBanner,
              { backgroundColor: colors.bestieBackground, borderColor: colors.warning },
            ]}
            onPress={() => navigation.navigate('CloudBackupSync')}
          >
            <Icon name="shield" size={18} color={colors.warning} />
            <Text style={[styles.backupBannerText, { color: colors.text }]}>
              {t.sync.backupBanner}
            </Text>
          </TouchableOpacity>
        ) : null}


        {/* 7 Easy Ways Grid */}
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          7 Easy Ways to Save a Contact
        </Text>
        <View style={styles.methodsGrid}>
          {METHODS.map((m) => (
            <TouchableOpacity
              key={m.key}
              style={[
                styles.methodTile,
                shadows.subtle,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
              onPress={m.onPress}
              activeOpacity={0.8}
            >
              <View style={[styles.methodIcon, { backgroundColor: `${m.color}18` }]}>
                <Icon name={m.icon} size={20} color={m.color} strokeWidth={2.2} />
              </View>
              <Text style={[styles.methodTitle, { color: colors.text }]} numberOfLines={2}>
                {m.title}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={[
              styles.methodTile,
              shadows.subtle,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
            onPress={() => navigation.navigate('ReviewScannedContact', {})}
            activeOpacity={0.8}
          >
            <View style={[styles.methodIcon, { backgroundColor: colors.surfaceVariant }]}>
              <Icon name="plus" size={20} color={colors.textSecondary} strokeWidth={2.2} />
            </View>
            <Text style={[styles.methodTitle, { color: colors.text }]} numberOfLines={2}>
              Manual Entry
            </Text>
          </TouchableOpacity>
        </View>

        {/* Saved Contacts Header + Search + Filters */}
        <View style={styles.savedHeaderRow}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>
            Saved Contacts ({filteredContacts.length})
          </Text>
          <TouchableOpacity
            style={[
              styles.gridToggleBtn,
              { backgroundColor: colors.primaryLight, borderColor: colors.border },
            ]}
            onPress={() => setPhotoGridMode(!photoGridMode)}
          >
            <Icon name={photoGridMode ? 'list' : 'grid'} size={16} color={colors.primary} />
            <Text style={[styles.gridToggleText, { color: colors.primary }]}>
              {photoGridMode ? 'List' : 'Photo Tiles'}
            </Text>
          </TouchableOpacity>
        </View>

        <View
          style={[
            styles.searchWrap,
            { backgroundColor: colors.searchBackground, borderColor: colors.border },
          ]}
        >
          <Icon name="search" size={18} color={colors.textTertiary} />
          <TextInput
            style={[styles.searchInput, { color: colors.text }]}
            value={search}
            onChangeText={setSearch}
            placeholder="Search saved cards, names, numbers..."
            placeholderTextColor={colors.textTertiary}
          />
        </View>

        <View style={styles.filterRow}>
          {(['all', 'personal', 'business', 'replaced'] as const).map((f) => {
            const active = filter === f;
            return (
              <TouchableOpacity
                key={f}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active
                      ? colors.chipActiveBackground
                      : colors.chipBackground,
                  },
                ]}
                onPress={() => setFilter(f)}
              >
                <Text
                  style={[
                    styles.filterText,
                    { color: active ? colors.chipActiveText : colors.chipText },
                  ]}
                >
                  {f === 'replaced'
                    ? `Replaced (${recentlyReplaced.length})`
                    : f.charAt(0).toUpperCase() + f.slice(1)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {filter === 'replaced' ? (
          recentlyReplaced.length === 0 ? (
            <Text style={[styles.emptyMsg, { color: colors.textSecondary }]}>
              No replaced contacts in the last 7 days.
            </Text>
          ) : (
            recentlyReplaced.map((rec) => (
              <View
                key={rec.id}
                style={[
                  styles.contactCard,
                  shadows.subtle,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.contactName, { color: colors.text }]}>
                    {rec.contact.name || rec.contact.company || 'Unnamed'}
                  </Text>
                  <Text style={[styles.contactMeta, { color: colors.textSecondary }]}>
                    {rec.contact.phones[0]?.number || ''} • Replaced{' '}
                    {new Date(rec.replacedAt).toLocaleDateString()}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.restoreBtn, { backgroundColor: colors.primary }]}
                  onPress={async () => {
                    await ScannedContactsRepository.saveNewOrUpdated({
                      name: rec.contact.name,
                      nameSource: rec.contact.nameSource,
                      type: rec.contact.type,
                      phones: rec.contact.phones,
                      emails: rec.contact.emails,
                      company: rec.contact.company || '',
                      designation: rec.contact.designation || '',
                      address: rec.contact.address || {},
                      links: rec.contact.links || [],
                      tags: rec.contact.tags || [],
                      notes: rec.contact.notes || '',
                      photoUrl: rec.contact.photoUrl,
                      source: rec.contact.source,
                      ocrEngine: rec.contact.ocrEngine || 'none',
                      rawText: '',
                      confidence: 1,
                    });
                    loadContacts();
                  }}
                >
                  <Text style={styles.restoreText}>Restore</Text>
                </TouchableOpacity>
              </View>
            ))
          )
        ) : filteredContacts.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              shadows.subtle,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.primaryLight }]}>
              <Icon name="scan" size={28} color={colors.primary} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.text }]}>
              No Scanned Contacts Yet
            </Text>
            <Text style={[styles.emptyMsg, { color: colors.textSecondary }]}>
              Tap "Camera Scan" or any of the methods above to save offline in seconds.
            </Text>
          </View>
        ) : photoGridMode ? (
          <View style={styles.photoGrid}>
            {filteredContacts.map((c) => (
              <TouchableOpacity
                key={c.id}
                style={[
                  styles.photoTile,
                  shadows.subtle,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
                onPress={() => navigation.navigate('ScanContactDetail', { contactId: c.id })}
              >
                {c.photoUrl ? (
                  <Image source={{ uri: c.photoUrl }} style={styles.tilePhoto} />
                ) : (
                  <View style={[styles.tilePlaceholder, { backgroundColor: colors.primaryLight }]}>
                    <Text style={[styles.tileInitial, { color: colors.primary }]}>
                      {(c.name || c.company || '?').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                )}
                <Text style={[styles.tileName, { color: colors.text }]} numberOfLines={1}>
                  {c.name || c.company || formatPhoneForDisplay(c.phones[0]?.number || '')}
                </Text>
                <TouchableOpacity
                  style={[styles.tileCallBtn, { backgroundColor: colors.call }]}
                  onPress={() =>
                    c.phones[0]?.number && Linking.openURL(`tel:${c.phones[0].number}`)
                  }
                >
                  <Icon name="phone" size={14} color="#FFFFFF" />
                  <Text style={styles.tileCallText}>Call</Text>
                </TouchableOpacity>
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          filteredContacts.map((c) => (
            <TouchableOpacity
              key={c.id}
              style={[
                styles.contactCard,
                shadows.subtle,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
              onPress={() => navigation.navigate('ScanContactDetail', { contactId: c.id })}
            >
              {c.photoUrl ? (
                <Image source={{ uri: c.photoUrl }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatarFallback, { backgroundColor: colors.primaryLight }]}>
                  <Text style={[styles.avatarLetter, { color: colors.primary }]}>
                    {(c.name || c.company || '?').charAt(0).toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={[styles.contactName, { color: colors.text }]} numberOfLines={1}>
                  {c.name || c.company || 'Unnamed'}
                </Text>
                <Text style={[styles.contactMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {formatPhoneForDisplay(c.phones[0]?.number || '')}
                  {c.company && c.name ? ` • ${c.company}` : ''}
                </Text>
              </View>
              <Icon
                name={c.syncStatus === 'synced' ? 'check-circle' : 'clock'}
                size={16}
                color={c.syncStatus === 'synced' ? colors.success : colors.warning}
              />
              <TouchableOpacity
                style={[styles.qrMiniBtn, { backgroundColor: colors.primaryLight }]}
                onPress={() => navigation.navigate('ContactQRView', { contact: c })}
              >
                <Icon name="qr-code" size={18} color={colors.primary} />
              </TouchableOpacity>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  backBtn: { padding: 4 },
  headerLogoBadge: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 19, fontWeight: '800', letterSpacing: -0.3 },
  headerSub: { fontSize: 11.5, marginTop: 1 },
  processingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  processingText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 40 },
  backupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    padding: 12,
    borderRadius: borderRadius.md,
  },
  backupBannerText: { flex: 1, fontSize: 12.5, fontWeight: '700' },
  sectionTitle: { fontSize: 14.5, fontWeight: '800' },
  methodsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  methodTile: {
    width: '22.5%',
    minWidth: 70,
    flexGrow: 1,
    borderRadius: borderRadius.md,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
  },
  methodIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodTitle: { fontSize: 11.5, fontWeight: '700', textAlign: 'center' },
  savedHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  gridToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  gridToggleText: { fontSize: 12, fontWeight: '700' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 14,
    height: 44,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14.5 },
  filterRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
  },
  filterText: { fontSize: 12, fontWeight: '700' },
  emptyCard: {
    borderRadius: borderRadius.lg,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800' },
  emptyMsg: { fontSize: 13, textAlign: 'center', lineHeight: 18 },
  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    padding: 12,
    gap: 12,
    borderWidth: 1,
  },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarFallback: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { fontSize: 18, fontWeight: '800' },
  contactName: { fontSize: 15, fontWeight: '700' },
  contactMeta: { fontSize: 12.5, marginTop: 2 },
  qrMiniBtn: {
    padding: 8,
    borderRadius: 10,
  },
  restoreBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  restoreText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12.5 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoTile: {
    width: '48%',
    borderRadius: borderRadius.lg,
    padding: 12,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
  },
  tilePhoto: { width: 84, height: 84, borderRadius: 42 },
  tilePlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileInitial: { fontSize: 32, fontWeight: '800' },
  tileName: { fontSize: 14.5, fontWeight: '700' },
  tileCallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 12,
  },
  tileCallText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12.5 },
});
