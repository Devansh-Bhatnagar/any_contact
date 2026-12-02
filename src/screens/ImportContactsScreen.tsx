import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  Alert,
  Platform,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Icon } from '../components/common/Icon';
import { BigButton } from '../components/scan/BigButton';
import { ContactsPermissionExplainerModal } from '../components/scan/ContactsPermissionExplainerModal';
import {
  captureShopLocation,
  enableNfcListener,
  getNfcStatus,
  pickContactImportFile,
} from '../features/capture/intake';
import { parseContactInput } from '../features/parser/contactParser';
import { parseVCards } from '../features/parser/vcard';
import {
  ExcelColumnMapping,
  ExcelTargetField,
  mapExcelRowsToContacts,
  ParsedExcelSheet,
  parseExcelWorkbook,
} from '../features/parser/excel';
import { ScannedContactsRepository } from '../features/contacts/repository';
import { DeviceContactsService } from '../services/deviceContactsService';
import {
  requestLocationPermission,
  requestReadContactsPermission,
} from '../features/permissions/permissions';
import { normalizeToE164 } from '../features/parser/phoneUtils';
import { ParsedContactDraft } from '../features/contacts/types';

const TARGET_FIELDS: ExcelTargetField[] = [
  'name',
  'phone',
  'phone2',
  'email',
  'company',
  'designation',
  'address',
  'notes',
  'type',
  'ignore',
];

export const ImportContactsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const initialExcel: ParsedExcelSheet | undefined = route.params?.excelSheet;
  const [excelSheet, setExcelSheet] = useState<ParsedExcelSheet | null>(initialExcel || null);
  const [columnMap, setColumnMap] = useState<ExcelColumnMapping>(
    initialExcel?.suggestedMapping || {}
  );
  const [pasteText, setPasteText] = useState('');
  const [showPhonePermExplainer, setShowPhonePermExplainer] = useState(false);
  const [busy, setBusy] = useState(false);

  const handlePickFile = async () => {
    try {
      setBusy(true);
      const file = await pickContactImportFile();
      if (!file) return;

      if (file.name.toLowerCase().endsWith('.vcf') || file.mimeType.includes('vcard')) {
        const text = file.text || '';
        const parsed = parseVCards(text);
        if (parsed.length === 0) {
          Alert.alert('Empty VCF', 'No contacts found in this VCF file.');
          return;
        }
        if (parsed.length === 1) {
          navigation.navigate('ReviewScannedContact', {
            draft: { ...parsed[0], source: 'file' },
          });
        } else {
          const summary = await ScannedContactsRepository.bulkImport(parsed);
          Alert.alert(
            'VCF Import Complete',
            `Imported ${summary.created} new, merged ${summary.merged} duplicates, skipped ${summary.skipped}.`
          );
          navigation.goBack();
        }
        return;
      }

      // Excel or CSV
      const isCsv = file.name.toLowerCase().endsWith('.csv') && !!file.text;
      const sheet = parseExcelWorkbook(isCsv ? file.text! : file.base64, !isCsv);
      if (sheet.rows.length === 0) {
        Alert.alert('Empty Sheet', 'No rows found in this spreadsheet.');
        return;
      }
      setExcelSheet(sheet);
      setColumnMap(sheet.suggestedMapping);
    } catch (err: any) {
      Alert.alert('Import Error', err?.message || 'Failed to read file.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmExcelImport = async () => {
    if (!excelSheet) return;
    try {
      setBusy(true);
      const { valid, skipped } = mapExcelRowsToContacts(excelSheet.rows, columnMap);
      if (valid.length === 0) {
        Alert.alert('No Valid Numbers', 'Map at least one column to Phone before importing.');
        return;
      }
      const summary = await ScannedContactsRepository.bulkImport(valid);
      Alert.alert(
        'Bulk Import Summary',
        `Created: ${summary.created}\nMerged duplicates: ${summary.merged}\nSkipped: ${summary.skipped + skipped}`,
        [{ text: 'Done', onPress: () => navigation.goBack() }]
      );
    } catch (err: any) {
      Alert.alert('Import Error', err?.message || 'Failed to import rows.');
    } finally {
      setBusy(false);
    }
  };

  const handleParsePasteOrLink = () => {
    if (!pasteText.trim()) {
      Alert.alert('Paste Text or Link', 'Paste an SMS, WhatsApp text, tel:, or social profile URL.');
      return;
    }
    const source = /^https?:\/\/(?:www\.)?(instagram|facebook|fb|linkedin|youtube)/i.test(
      pasteText.trim()
    )
      ? 'social'
      : /^(?:tel|mailto|sms):/i.test(pasteText.trim())
      ? 'link'
      : 'share';

    const draft = parseContactInput(pasteText.trim(), source);
    navigation.navigate('ReviewScannedContact', { draft });
  };

  const handleNfcTap = async () => {
    const status = await getNfcStatus();
    if (!status.supported) {
      Alert.alert('NFC Not Supported', 'This phone does not have NFC hardware.');
      return;
    }
    if (!status.enabled) {
      Alert.alert('Turn On NFC', 'Please enable NFC in your phone settings and tap the card/phone.');
      return;
    }
    await enableNfcListener();
    Alert.alert(
      'Ready for NFC Tap',
      'Hold another NFC phone or vCard tag to the back of this phone.'
    );
  };

  const handleSaveShopLocation = async () => {
    try {
      const ok = await requestLocationPermission();
      if (!ok) return;
      setBusy(true);
      const loc = await captureShopLocation();
      const draft: ParsedContactDraft = {
        name: '',
        nameSource: 'typed',
        type: 'business',
        phones: [],
        emails: [],
        company: '',
        designation: '',
        address: { text: loc.address, lat: loc.lat, lng: loc.lng },
        links: [
          {
            type: 'other',
            url: `https://maps.google.com/?q=${loc.lat},${loc.lng}`,
          },
        ],
        tags: ['shop-location'],
        notes: '',
        source: 'location',
        ocrEngine: 'none',
        rawText: loc.address,
        confidence: 1,
      };
      navigation.navigate('ReviewScannedContact', { draft });
    } catch (err: any) {
      Alert.alert('Location Error', err?.message || 'Could not get GPS location.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportDevicePhonebook = async () => {
    const granted = await requestReadContactsPermission();
    setShowPhonePermExplainer(false);
    if (!granted) {
      Alert.alert(
        'Permission Declined',
        'No problem! The app works fully without phone contacts. You can allow later in Settings.'
      );
      return;
    }
    try {
      setBusy(true);
      const rawList = await DeviceContactsService.fetchContacts();
      const drafts: ParsedContactDraft[] = rawList
        .map((c) => {
          const phones = (c.phoneNumbers || [])
            .map((p, idx) => {
              const e164 = normalizeToE164(p.number);
              if (!e164) return null;
              const lbl = p.label.toLowerCase();
              return {
                number: e164,
                label: (lbl === 'work' || lbl === 'home' ? lbl : 'mobile') as 'work' | 'home' | 'mobile',
                primary: idx === 0,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          return {
            name: c.name,
            nameSource: 'import' as const,
            type: 'personal' as const,
            phones,
            emails: c.email ? [{ address: c.email, label: 'personal' }] : [],
            company: c.company || '',
            designation: c.designation || '',
            address: c.address ? { text: c.address } : {},
            links: [],
            tags: ['phonebook'],
            notes: '',
            source: 'phonebook' as const,
            ocrEngine: 'none' as const,
            rawText: '',
            confidence: 1,
          };
        })
        .filter((d) => d.phones.length > 0);

      const summary = await ScannedContactsRepository.bulkImport(drafts);
      Alert.alert(
        'Phone Contacts Imported',
        `Imported: ${summary.created}\nDuplicates merged: ${summary.merged}`
      );
      navigation.goBack();
    } catch (err: any) {
      Alert.alert('Import Error', err?.message || 'Failed to read phone contacts.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: topPadding + 8 }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Icon name="arrow-left" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Import, Links, NFC & Location</Text>
        <View style={{ width: 34 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {excelSheet ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              Map Excel Columns ({excelSheet.rows.length} rows)
            </Text>
            {excelSheet.truncated ? (
              <Text style={styles.warnText}>
                File exceeded 5,000 rows; importing first 5,000 rows.
              </Text>
            ) : null}
            {excelSheet.headers.map((header) => {
              const current = columnMap[header] || 'ignore';
              return (
                <View key={header} style={styles.mapRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.colHeader}>{header}</Text>
                    <Text style={styles.colSample} numberOfLines={1}>
                      e.g. {excelSheet.rows[0]?.[header] || '—'}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.mapCycleBtn}
                    onPress={() => {
                      const next =
                        TARGET_FIELDS[(TARGET_FIELDS.indexOf(current) + 1) % TARGET_FIELDS.length];
                      setColumnMap({ ...columnMap, [header]: next });
                    }}
                  >
                    <Text style={styles.mapCycleText}>{current.toUpperCase()}</Text>
                  </TouchableOpacity>
                </View>
              );
            })}
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleConfirmExcelImport}
              disabled={busy}
            >
              <Text style={styles.primaryBtnText}>
                {busy ? 'Importing...' : `Import ${excelSheet.rows.length} Rows`}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>File & Phonebook Import</Text>
              <BigButton
                title="Pick VCF, Excel (.xlsx), or CSV File"
                subtitle="Bulk import up to 5,000 contacts with column mapping"
                icon="file-text"
                loading={busy}
                onPress={handlePickFile}
              />
              <BigButton
                title="Import Existing Phone Contacts"
                subtitle="Reads phonebook & removes duplicates automatically"
                icon="contacts"
                color="#0284C7"
                onPress={() => setShowPhonePermExplainer(true)}
              />
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Paste Message, Number, or Social Link</Text>
              <TextInput
                style={styles.pasteInput}
                value={pasteText}
                onChangeText={setPasteText}
                placeholder="Paste WhatsApp/SMS text, tel:+91..., or Instagram/LinkedIn profile URL..."
                placeholderTextColor="#94A3B8"
                multiline
              />
              <TouchableOpacity style={styles.primaryBtn} onPress={handleParsePasteOrLink}>
                <Text style={styles.primaryBtnText}>Extract & Review Contact</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>NFC & Shop Location</Text>
              <BigButton
                title="Tap Phone / NFC Card"
                subtitle="Read NDEF vCard tag by tapping devices together"
                icon="zap"
                color="#7C3AED"
                onPress={handleNfcTap}
              />
              <BigButton
                title="Save Shop GPS Pin & Address"
                subtitle="Capture current map coordinates + street address"
                icon="map-pin"
                color="#D97706"
                loading={busy}
                onPress={handleSaveShopLocation}
              />
            </View>
          </>
        )}
      </ScrollView>

      <ContactsPermissionExplainerModal
        visible={showPhonePermExplainer}
        onAllow={handleImportDevicePhonebook}
        onLater={() => setShowPhonePermExplainer(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  scrollContent: { padding: 16, gap: 14 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  pasteInput: {
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    minHeight: 84,
    fontSize: 14.5,
    color: '#0F172A',
    textAlignVertical: 'top',
    backgroundColor: '#F8FAFC',
  },
  primaryBtn: {
    backgroundColor: '#0F766E',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  mapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: 10,
  },
  colHeader: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  colSample: { fontSize: 12, color: '#64748B' },
  mapCycleBtn: {
    backgroundColor: '#CCFBF1',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  mapCycleText: { fontSize: 12, fontWeight: '800', color: '#0F766E' },
  warnText: { fontSize: 12, color: '#D97706', fontWeight: '600' },
});
