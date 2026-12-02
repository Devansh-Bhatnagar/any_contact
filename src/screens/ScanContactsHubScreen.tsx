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
import { getTranslations, AppLanguage } from '../i18n';
import { formatPhoneForDisplay } from '../features/parser/phoneUtils';

export const ScanContactsHubScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const [lang, setLang] = useState<AppLanguage>('en');
  const t = getTranslations(lang);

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

      // Handle blur / dark retry tips (after 2 failures, offer voice or typing)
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

      // Prompt Telugu reading pack if Telugu script detected & not downloaded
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

      // Cloud fallback ONLY as last resort if both on-device engines failed and user agrees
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

  const handleVoiceCapture = async () => {
    const ok = await requestMicrophonePermission();
    if (!ok) {
      Alert.alert('Microphone Permission', 'Allow microphone access to save contacts by voice.');
      return;
    }
    Alert.alert('Choose Voice Language', 'Speak like: "Ramu, number 98480 12345"', [
      {
        text: 'English (India)',
        onPress: async () => {
          const spoken = await startVoiceSpeechInput('en-IN');
          if (spoken) {
            const draft = parseContactInput(spoken, 'voice');
            navigation.navigate('ReviewScannedContact', { draft });
          }
        },
      },
      {
        text: 'తెలుగు (Telugu)',
        onPress: async () => {
          const spoken = await startVoiceSpeechInput('te-IN');
          if (spoken) {
            const draft = parseContactInput(spoken, 'voice');
            navigation.navigate('ReviewScannedContact', { draft });
          }
        },
      },
      {
        text: 'हिंदी (Hindi)',
        onPress: async () => {
          const spoken = await startVoiceSpeechInput('hi-IN');
          if (spoken) {
            const draft = parseContactInput(spoken, 'voice');
            navigation.navigate('ReviewScannedContact', { draft });
          }
        },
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
    { key: 'camera', title: t.methods.camera, icon: 'camera', color: '#0F766E', onPress: handleCameraScan },
    { key: 'voice', title: t.methods.voice, icon: 'mic', color: '#059669', onPress: handleVoiceCapture },
    { key: 'gallery', title: t.methods.gallery, icon: 'image', color: '#0284C7', onPress: handleGalleryScan },
    {
      key: 'import',
      title: t.methods.import,
      icon: 'file-text',
      color: '#7C3AED',
      onPress: () => navigation.navigate('ImportContacts'),
    },
    { key: 'qr', title: t.methods.qr, icon: 'qr-code', color: '#D97706', onPress: handleQrScan },
    {
      key: 'links',
      title: t.methods.links,
      icon: 'globe',
      color: '#2563EB',
      onPress: () => navigation.navigate('ImportContacts'),
    },
    {
      key: 'nfc',
      title: t.methods.nfc,
      icon: 'map-pin',
      color: '#0D9488',
      onPress: () => navigation.navigate('ImportContacts'),
    },
  ];

  return (
    <View style={styles.container}>
      {/* Teal Branded Header */}
      <View style={[styles.header, { paddingTop: topPadding + 10 }]}>
        {navigation.canGoBack() ? (
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Icon name="arrow-left" size={22} color="#FFFFFF" />
          </TouchableOpacity>
        ) : (
          <View style={{ padding: 4 }}>
            <Icon name="scan" size={22} color="#CCFBF1" />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>{t.appTitle}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {t.subtitle}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.langPill}
          onPress={() => setLang(lang === 'en' ? 'te' : 'en')}
        >
          <Text style={styles.langText}>{lang === 'en' ? 'తెలుగు' : 'EN'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.syncHeaderBtn}
          onPress={() => navigation.navigate('CloudBackupSync')}
        >
          <Icon name="refresh" size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      {processingLabel ? (
        <View style={styles.processingBar}>
          <ActivityIndicator size="small" color="#FFFFFF" />
          <Text style={styles.processingText}>{processingLabel}</Text>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {showBackupBanner ? (
          <TouchableOpacity
            style={styles.backupBanner}
            onPress={() => navigation.navigate('CloudBackupSync')}
          >
            <Icon name="shield" size={18} color="#92400E" />
            <Text style={styles.backupBannerText}>{t.sync.backupBanner}</Text>
          </TouchableOpacity>
        ) : null}

        {/* Primary Hero Action: Instant Card Scan */}
        <TouchableOpacity style={styles.heroScanBtn} onPress={handleCameraScan} activeOpacity={0.85}>
          <View style={styles.heroIconWrap}>
            <Icon name="scan" size={28} color="#0F766E" strokeWidth={2.4} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle}>Scan Visiting Card / Shop Board</Text>
            <Text style={styles.heroSub}>
              100% Free On-Device OCR • Auto-fills Name, Phone, Email, Company & Address
            </Text>
          </View>
          <Icon name="chevron-right" size={22} color="#FFFFFF" />
        </TouchableOpacity>

        {/* 7 Easy Ways Grid */}
        <Text style={styles.sectionTitle}>7 Easy Ways to Save a Contact</Text>
        <View style={styles.methodsGrid}>
          {METHODS.map((m) => (
            <TouchableOpacity
              key={m.key}
              style={styles.methodTile}
              onPress={m.onPress}
              activeOpacity={0.8}
            >
              <View style={[styles.methodIcon, { backgroundColor: `${m.color}18` }]}>
                <Icon name={m.icon} size={20} color={m.color} strokeWidth={2.2} />
              </View>
              <Text style={styles.methodTitle} numberOfLines={2}>
                {m.title}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={styles.methodTile}
            onPress={() => navigation.navigate('ReviewScannedContact', {})}
            activeOpacity={0.8}
          >
            <View style={[styles.methodIcon, { backgroundColor: '#F1F5F9' }]}>
              <Icon name="plus" size={20} color="#334155" strokeWidth={2.2} />
            </View>
            <Text style={styles.methodTitle} numberOfLines={2}>
              Manual Entry
            </Text>
          </TouchableOpacity>
        </View>

        {/* Saved Contacts Header + Search + Filters */}
        <View style={styles.savedHeaderRow}>
          <Text style={styles.sectionTitle}>Saved Contacts ({filteredContacts.length})</Text>
          <TouchableOpacity
            style={styles.gridToggleBtn}
            onPress={() => setPhotoGridMode(!photoGridMode)}
          >
            <Icon name={photoGridMode ? 'list' : 'grid'} size={16} color="#0F766E" />
            <Text style={styles.gridToggleText}>
              {photoGridMode ? 'List' : 'Photo Tiles'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.searchWrap}>
          <Icon name="search" size={18} color="#64748B" />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search saved cards, names, numbers..."
            placeholderTextColor="#94A3B8"
          />
        </View>

        <View style={styles.filterRow}>
          {(['all', 'personal', 'business', 'replaced'] as const).map((f) => (
            <TouchableOpacity
              key={f}
              style={[styles.filterChip, filter === f && styles.filterChipActive]}
              onPress={() => setFilter(f)}
            >
              <Text style={[styles.filterText, filter === f && styles.filterTextActive]}>
                {f === 'replaced'
                  ? `Replaced (${recentlyReplaced.length})`
                  : f.charAt(0).toUpperCase() + f.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {filter === 'replaced' ? (
          recentlyReplaced.length === 0 ? (
            <Text style={styles.emptyMsg}>No replaced contacts in the last 7 days.</Text>
          ) : (
            recentlyReplaced.map((rec) => (
              <View key={rec.id} style={styles.contactCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.contactName}>
                    {rec.contact.name || rec.contact.company || 'Unnamed'}
                  </Text>
                  <Text style={styles.contactMeta}>
                    {rec.contact.phones[0]?.number || ''} • Replaced{' '}
                    {new Date(rec.replacedAt).toLocaleDateString()}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.restoreBtn}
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
          <View style={styles.emptyCard}>
            <Icon name="scan" size={32} color="#0F766E" />
            <Text style={styles.emptyTitle}>No Scanned Contacts Yet</Text>
            <Text style={styles.emptyMsg}>
              Tap "Scan Visiting Card" or any of the 7 methods above to save offline in seconds.
            </Text>
          </View>
        ) : photoGridMode ? (
          <View style={styles.photoGrid}>
            {filteredContacts.map((c) => (
              <TouchableOpacity
                key={c.id}
                style={styles.photoTile}
                onPress={() => navigation.navigate('ScanContactDetail', { contactId: c.id })}
              >
                {c.photoUrl ? (
                  <Image source={{ uri: c.photoUrl }} style={styles.tilePhoto} />
                ) : (
                  <View style={styles.tilePlaceholder}>
                    <Text style={styles.tileInitial}>
                      {(c.name || c.company || '?').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                )}
                <Text style={styles.tileName} numberOfLines={1}>
                  {c.name || c.company || formatPhoneForDisplay(c.phones[0]?.number || '')}
                </Text>
                <TouchableOpacity
                  style={styles.tileCallBtn}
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
              style={styles.contactCard}
              onPress={() => navigation.navigate('ScanContactDetail', { contactId: c.id })}
            >
              {c.photoUrl ? (
                <Image source={{ uri: c.photoUrl }} style={styles.avatar} />
              ) : (
                <View style={styles.avatarFallback}>
                  <Text style={styles.avatarLetter}>
                    {(c.name || c.company || '?').charAt(0).toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.contactName} numberOfLines={1}>
                  {c.name || c.company || 'Unnamed'}
                </Text>
                <Text style={styles.contactMeta} numberOfLines={1}>
                  {formatPhoneForDisplay(c.phones[0]?.number || '')}
                  {c.company && c.name ? ` • ${c.company}` : ''}
                </Text>
              </View>
              <Icon
                name={c.syncStatus === 'synced' ? 'check-circle' : 'clock'}
                size={16}
                color={c.syncStatus === 'synced' ? '#10B981' : '#F59E0B'}
              />
              <TouchableOpacity
                style={styles.qrMiniBtn}
                onPress={() => navigation.navigate('ContactQRView', { contact: c })}
              >
                <Icon name="qr-code" size={18} color="#0F766E" />
              </TouchableOpacity>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F766E',
    paddingHorizontal: 14,
    paddingBottom: 14,
    gap: 10,
  },
  backBtn: { padding: 4 },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#FFFFFF' },
  headerSub: { fontSize: 11.5, color: '#CCFBF1' },
  langPill: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  langText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  syncHeaderBtn: { padding: 6 },
  processingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#115E59',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  processingText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 40 },
  backupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 1,
    padding: 12,
    borderRadius: 14,
  },
  backupBannerText: { flex: 1, fontSize: 12.5, fontWeight: '700', color: '#92400E' },
  heroScanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F766E',
    borderRadius: 20,
    padding: 16,
    gap: 14,
  },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { fontSize: 16.5, fontWeight: '800', color: '#FFFFFF' },
  heroSub: { fontSize: 12, color: '#CCFBF1', marginTop: 2, lineHeight: 16 },
  sectionTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F172A' },
  methodsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  methodTile: {
    width: '23%',
    minWidth: 74,
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 10,
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  methodIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodTitle: { fontSize: 11.5, fontWeight: '700', color: '#1E293B', textAlign: 'center' },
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
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  gridToggleText: { fontSize: 12, fontWeight: '700', color: '#0F766E' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14.5, color: '#0F172A' },
  filterRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
  },
  filterChipActive: { backgroundColor: '#0F766E' },
  filterText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  filterTextActive: { color: '#FFFFFF' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  emptyMsg: { fontSize: 13, color: '#64748B', textAlign: 'center', lineHeight: 18 },
  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarFallback: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { fontSize: 18, fontWeight: '800', color: '#0F766E' },
  contactName: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  contactMeta: { fontSize: 12.5, color: '#64748B', marginTop: 2 },
  qrMiniBtn: {
    padding: 8,
    backgroundColor: '#F0FDFA',
    borderRadius: 10,
  },
  restoreBtn: {
    backgroundColor: '#0F766E',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  restoreText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12.5 },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoTile: {
    width: '48%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tilePhoto: { width: 84, height: 84, borderRadius: 42 },
  tilePlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileInitial: { fontSize: 32, fontWeight: '800', color: '#0F766E' },
  tileName: { fontSize: 14.5, fontWeight: '700', color: '#0F172A' },
  tileCallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#0F766E',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 12,
  },
  tileCallText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12.5 },
});
