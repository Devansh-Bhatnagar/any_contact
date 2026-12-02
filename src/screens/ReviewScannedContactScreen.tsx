import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  Image,
  Switch,
  Platform,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Icon } from '../components/common/Icon';
import { NamePromptModal } from '../components/scan/NamePromptModal';
import { DuplicateMergeModal } from '../components/scan/DuplicateMergeModal';
import {
  ContactPhone,
  ContactType,
  NameSource,
  ParsedContactDraft,
  PhoneLabel,
  ScannedContact,
} from '../features/contacts/types';
import { isValidPhoneNumber, normalizeToE164 } from '../features/parser/phoneUtils';
import { findDuplicateByPhone } from '../features/contacts/dedupe';
import { ScannedContactsRepository } from '../features/contacts/repository';
import {
  captureProfilePhotoWithCamera,
  compressAndCachePhoto,
  pickPhotoFromGallery,
} from '../features/contacts/photo';
import { captureShopLocation } from '../features/capture/intake';
import {
  requestCameraPermission,
  requestLocationPermission,
} from '../features/permissions/permissions';
import { runSyncNow } from '../features/sync/syncEngine';

export const ReviewScannedContactScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const initialDraft: ParsedContactDraft = route.params?.draft || {
    name: '',
    nameSource: 'typed',
    type: 'business',
    phones: [{ number: '', label: 'mobile', primary: true }],
    emails: [],
    company: '',
    designation: '',
    address: {},
    links: [],
    tags: [],
    notes: '',
    source: 'manual',
    ocrEngine: 'none',
    rawText: '',
    confidence: 1,
  };
  const existingId: string | undefined = route.params?.existingId;
  const scannedImageUri: string | undefined = route.params?.scannedImageUri;

  const [name, setName] = useState(initialDraft.name || '');
  const [nameSource, setNameSource] = useState<NameSource>(initialDraft.nameSource || 'typed');
  const [type, setType] = useState<ContactType>(initialDraft.type || 'business');
  const [photoUrl, setPhotoUrl] = useState<string | undefined>(initialDraft.photoUrl);
  const [phones, setPhones] = useState<ContactPhone[]>(
    initialDraft.phones.length > 0
      ? initialDraft.phones
      : [{ number: '', label: 'mobile', primary: true }]
  );
  const [email, setEmail] = useState(initialDraft.emails[0]?.address || '');
  const [company, setCompany] = useState(initialDraft.company || '');
  const [designation, setDesignation] = useState(initialDraft.designation || '');
  const [addressText, setAddressText] = useState(initialDraft.address?.text || '');
  const [lat, setLat] = useState<number | undefined>(initialDraft.address?.lat);
  const [lng, setLng] = useState<number | undefined>(initialDraft.address?.lng);
  const [website, setWebsite] = useState(initialDraft.links[0]?.url || '');
  const [notes, setNotes] = useState(initialDraft.notes || '');
  const [saveToPhoneApp, setSaveToPhoneApp] = useState(false);

  const [showNamePrompt, setShowNamePrompt] = useState(
    !initialDraft.name?.trim() && !initialDraft.photoUrl && initialDraft.phones.length > 0
  );
  const [duplicateMatch, setDuplicateMatch] = useState<{
    existing: ScannedContact;
    matchedPhone: string;
    pendingDraft: ParsedContactDraft;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const phoneValidations = useMemo(
    () =>
      phones.map((p) => ({
        raw: p.number,
        valid: p.number.trim().length > 0 && isValidPhoneNumber(p.number),
      })),
    [phones]
  );

  const hasInvalidPhone = phoneValidations.some((v) => !v.valid);

  const handlePhotoAction = () => {
    Alert.alert('Profile Photo', 'Choose photo source (compressed to ~200 KB):', [
      {
        text: 'Take Photo',
        onPress: async () => {
          const ok = await requestCameraPermission();
          if (!ok) return;
          const uri = await captureProfilePhotoWithCamera();
          if (uri) {
            const compressed = await compressAndCachePhoto(uri);
            setPhotoUrl(compressed.uri);
            if (!name.trim()) setNameSource('photo');
          }
        },
      },
      {
        text: 'Gallery',
        onPress: async () => {
          const uri = await pickPhotoFromGallery();
          if (uri) {
            const compressed = await compressAndCachePhoto(uri);
            setPhotoUrl(compressed.uri);
            if (!name.trim()) setNameSource('photo');
          }
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handlePinLocation = async () => {
    try {
      const ok = await requestLocationPermission();
      if (!ok) {
        Alert.alert('Permission Needed', 'Allow location access to pin shop GPS.');
        return;
      }
      const loc = await captureShopLocation();
      setLat(loc.lat);
      setLng(loc.lng);
      if (!addressText.trim()) setAddressText(loc.address);
      Alert.alert('Location Pinned', `Saved GPS: ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`);
    } catch (err: any) {
      Alert.alert('Location', err?.message || 'Could not capture GPS location.');
    }
  };

  const buildDraftPayload = (): ParsedContactDraft => {
    const normalizedPhones: ContactPhone[] = phones
      .filter((p) => p.number.trim())
      .map((p, idx) => ({
        number: normalizeToE164(p.number) || p.number.trim(),
        label: p.label,
        primary: idx === 0,
      }));

    const links = [...initialDraft.links];
    if (website.trim()) {
      const cleanUrl = /^https?:\/\//i.test(website.trim())
        ? website.trim()
        : `https://${website.trim()}`;
      if (links.length > 0) links[0] = { ...links[0], url: cleanUrl };
      else links.push({ type: 'website', url: cleanUrl });
    }

    return {
      ...initialDraft,
      name: name.trim(),
      nameSource: name.trim() ? nameSource : photoUrl ? 'photo' : 'typed',
      type,
      photoUrl,
      phones: normalizedPhones,
      emails: email.trim() ? [{ address: email.trim().toLowerCase(), label: 'work' }] : [],
      company: company.trim(),
      designation: designation.trim(),
      address: { text: addressText.trim() || undefined, lat, lng },
      links,
      notes: notes.trim(),
    };
  };

  const handleSave = async () => {
    if (phones.length === 0 || hasInvalidPhone) {
      Alert.alert(
        'Invalid Phone Number',
        'Please fix the phone number highlighted in red before saving.'
      );
      return;
    }

    // Rule: Can't save without name or photo (3-ways-to-add-a-name rule)
    if (!name.trim() && !photoUrl) {
      setShowNamePrompt(true);
      return;
    }

    const draftPayload = buildDraftPayload();

    if (!existingId) {
      const existingList = await ScannedContactsRepository.listAll();
      const dup = findDuplicateByPhone(draftPayload.phones, existingList);
      if (dup) {
        setDuplicateMatch({
          existing: dup.existing,
          matchedPhone: dup.matchedPhone,
          pendingDraft: draftPayload,
        });
        return;
      }
    }

    await persistContact(draftPayload);
  };

  const persistContact = async (draftPayload: ParsedContactDraft) => {
    try {
      setSaving(true);
      const saved = await ScannedContactsRepository.saveNewOrUpdated(draftPayload, {
        existingId,
        writeToDeviceContacts: saveToPhoneApp,
      });
      runSyncNow().catch(() => undefined);
      navigation.replace('ScanContactDetail', { contactId: saved.id });
    } catch (err: any) {
      Alert.alert('Save Error', err?.message || 'Failed to save contact.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: topPadding + 8 }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Icon name="arrow-left" size={22} color="#0F172A" />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>
            {existingId ? 'Edit Contact' : 'Review & Save Contact'}
          </Text>
          <Text style={styles.headerSub}>
            Source: {initialDraft.source.toUpperCase()}
            {initialDraft.ocrEngine !== 'none' ? ` • ${initialDraft.ocrEngine.toUpperCase()} OCR` : ''}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.saveHeaderBtn, saving && { opacity: 0.6 }]}
          onPress={handleSave}
          disabled={saving}
        >
          <Text style={styles.saveHeaderText}>{saving ? 'Saving...' : 'Save'}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {scannedImageUri ? (
          <View style={styles.cardPreviewWrap}>
            <Image source={{ uri: scannedImageUri }} style={styles.cardPreview} resizeMode="cover" />
            <Text style={styles.cardPrivacyNote}>
              Card photo stays private on your phone
            </Text>
          </View>
        ) : null}

        {/* Type Tag + Profile Photo */}
        <View style={styles.sectionCard}>
          <View style={styles.typeRow}>
            <TouchableOpacity
              style={[styles.typeChip, type === 'personal' && styles.typeChipActive]}
              onPress={() => setType('personal')}
            >
              <Icon name="user" size={16} color={type === 'personal' ? '#FFFFFF' : '#0F766E'} />
              <Text style={[styles.typeText, type === 'personal' && styles.typeTextActive]}>
                Personal
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.typeChip, type === 'business' && styles.typeChipActive]}
              onPress={() => setType('business')}
            >
              <Icon
                name="briefcase"
                size={16}
                color={type === 'business' ? '#FFFFFF' : '#0F766E'}
              />
              <Text style={[styles.typeText, type === 'business' && styles.typeTextActive]}>
                Business
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity style={styles.photoRow} onPress={handlePhotoAction}>
            {photoUrl ? (
              <Image source={{ uri: photoUrl }} style={styles.avatarImg} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Icon name="camera" size={22} color="#0F766E" />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.photoTitle}>
                {photoUrl ? 'Change Profile Photo' : 'Add Face / Profile Photo'}
              </Text>
              <Text style={styles.photoSub}>
                Helps recognize family & friends easily (~200 KB)
              </Text>
            </View>
            <Icon name="chevron-right" size={18} color="#94A3B8" />
          </TouchableOpacity>
        </View>

        {/* Name + 3 Ways Trigger */}
        <View style={styles.sectionCard}>
          <View style={styles.labelRow}>
            <Text style={styles.fieldLabel}>Name</Text>
            <TouchableOpacity onPress={() => setShowNamePrompt(true)}>
              <Text style={styles.threeWaysLink}>Type / Speak / Photo</Text>
            </TouchableOpacity>
          </View>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={(v) => {
              setName(v);
              setNameSource('typed');
            }}
            placeholder="Full Name (or add photo)"
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.fieldLabel}>Phone Numbers *</Text>
          {phones.map((p, idx) => {
            const valid = phoneValidations[idx]?.valid;
            return (
              <View key={idx} style={styles.phoneRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }, !valid && styles.inputInvalid]}
                  value={p.number}
                  keyboardType="phone-pad"
                  onChangeText={(txt) => {
                    const next = [...phones];
                    next[idx] = { ...next[idx], number: txt };
                    setPhones(next);
                  }}
                  placeholder="+91 98480 12345"
                  placeholderTextColor="#94A3B8"
                />
                <TouchableOpacity
                  style={styles.labelPill}
                  onPress={() => {
                    const order: PhoneLabel[] = ['mobile', 'work', 'home', 'other'];
                    const nextLabel = order[(order.indexOf(p.label) + 1) % order.length];
                    const next = [...phones];
                    next[idx] = { ...next[idx], label: nextLabel };
                    setPhones(next);
                  }}
                >
                  <Text style={styles.labelPillText}>{p.label}</Text>
                </TouchableOpacity>
                {phones.length > 1 ? (
                  <TouchableOpacity
                    onPress={() => setPhones(phones.filter((_, i) => i !== idx))}
                    style={{ padding: 6 }}
                  >
                    <Icon name="trash" size={18} color="#EF4444" />
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
          {hasInvalidPhone ? (
            <Text style={styles.errorText}>
              Highlighted phone number is invalid. Fix it before saving.
            </Text>
          ) : null}
          {phones.length < 5 ? (
            <TouchableOpacity
              style={styles.addPhoneBtn}
              onPress={() =>
                setPhones([...phones, { number: '', label: 'work', primary: false }])
              }
            >
              <Icon name="plus" size={16} color="#0F766E" />
              <Text style={styles.addPhoneText}>Add Another Number</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Business & Contact Details */}
        <View style={styles.sectionCard}>
          <Text style={styles.fieldLabel}>Company / Shop Name</Text>
          <TextInput
            style={styles.input}
            value={company}
            onChangeText={setCompany}
            placeholder="Company or shop name"
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.fieldLabel}>Designation / Role</Text>
          <TextInput
            style={styles.input}
            value={designation}
            onChangeText={setDesignation}
            placeholder="Founder, Manager, Proprietor..."
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.fieldLabel}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            placeholder="name@company.com"
            placeholderTextColor="#94A3B8"
          />

          <View style={styles.labelRow}>
            <Text style={styles.fieldLabel}>Address / Shop Location</Text>
            <TouchableOpacity style={styles.pinBtn} onPress={handlePinLocation}>
              <Icon name="map-pin" size={14} color="#0F766E" />
              <Text style={styles.pinBtnText}>Pin GPS</Text>
            </TouchableOpacity>
          </View>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={addressText}
            onChangeText={setAddressText}
            placeholder="Shop no, street, area, pincode"
            placeholderTextColor="#94A3B8"
            multiline
          />
          {lat !== undefined && lng !== undefined ? (
            <Text style={styles.gpsText}>
              Pinned Coordinates: {lat.toFixed(5)}, {lng.toFixed(5)}
            </Text>
          ) : null}

          <Text style={styles.fieldLabel}>Website / Social Link</Text>
          <TextInput
            style={styles.input}
            value={website}
            onChangeText={setWebsite}
            autoCapitalize="none"
            placeholder="https://..."
            placeholderTextColor="#94A3B8"
          />

          <Text style={styles.fieldLabel}>Notes</Text>
          <TextInput
            style={[styles.input, styles.multiline]}
            value={notes}
            onChangeText={setNotes}
            placeholder="Any extra notes..."
            placeholderTextColor="#94A3B8"
            multiline
          />
        </View>

        {!existingId ? (
          <View style={[styles.sectionCard, styles.switchRow]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.photoTitle}>Also Save to Phone Contacts</Text>
              <Text style={styles.photoSub}>Write back to Android Contacts app too</Text>
            </View>
            <Switch
              value={saveToPhoneApp}
              onValueChange={setSaveToPhoneApp}
              trackColor={{ false: '#CBD5E1', true: '#14B8A6' }}
            />
          </View>
        ) : null}

        <TouchableOpacity
          style={[styles.primarySaveBtn, saving && { opacity: 0.6 }]}
          onPress={handleSave}
          disabled={saving}
        >
          <Text style={styles.primarySaveText}>{saving ? 'Saving...' : 'Save Contact'}</Text>
        </TouchableOpacity>
      </ScrollView>

      <NamePromptModal
        visible={showNamePrompt}
        phoneNumber={phones[0]?.number || ''}
        initialPhotoUrl={photoUrl}
        onClose={() => setShowNamePrompt(false)}
        onResolved={(res) => {
          if (res.name) setName(res.name);
          if (res.photoUrl) setPhotoUrl(res.photoUrl);
          setNameSource(res.nameSource);
          setShowNamePrompt(false);
        }}
      />

      <DuplicateMergeModal
        visible={!!duplicateMatch}
        existing={duplicateMatch?.existing || null}
        incoming={duplicateMatch?.pendingDraft || null}
        matchedPhone={duplicateMatch?.matchedPhone || ''}
        onMerge={async () => {
          if (!duplicateMatch) return;
          const merged = await ScannedContactsRepository.saveMerged(
            duplicateMatch.existing,
            duplicateMatch.pendingDraft
          );
          setDuplicateMatch(null);
          runSyncNow().catch(() => undefined);
          navigation.replace('ScanContactDetail', { contactId: merged.id });
        }}
        onKeepBoth={async () => {
          if (!duplicateMatch) return;
          const payload = duplicateMatch.pendingDraft;
          setDuplicateMatch(null);
          await persistContact(payload);
        }}
        onSkip={() => {
          setDuplicateMatch(null);
          navigation.goBack();
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  iconBtn: { padding: 6 },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 11.5, color: '#0F766E', fontWeight: '600' },
  saveHeaderBtn: {
    backgroundColor: '#0F766E',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
  },
  saveHeaderText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 40 },
  cardPreviewWrap: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 10,
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardPreview: { width: '100%', height: 150, borderRadius: 12 },
  cardPrivacyNote: { fontSize: 11.5, color: '#0F766E', fontWeight: '600' },
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  typeRow: { flexDirection: 'row', gap: 10 },
  typeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#0F766E',
    backgroundColor: '#F0FDFA',
  },
  typeChipActive: { backgroundColor: '#0F766E' },
  typeText: { fontSize: 14, fontWeight: '700', color: '#0F766E' },
  typeTextActive: { color: '#FFFFFF' },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 4 },
  avatarImg: { width: 54, height: 54, borderRadius: 27 },
  avatarPlaceholder: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoTitle: { fontSize: 14.5, fontWeight: '700', color: '#0F172A' },
  photoSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fieldLabel: { fontSize: 12.5, fontWeight: '700', color: '#475569', marginTop: 4 },
  threeWaysLink: { fontSize: 12.5, fontWeight: '700', color: '#0F766E' },
  input: {
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  inputInvalid: { borderColor: '#EF4444', backgroundColor: '#FEF2F2' },
  multiline: { minHeight: 68, textAlignVertical: 'top' },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  labelPill: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  labelPillText: { fontSize: 12, fontWeight: '700', color: '#0F766E', textTransform: 'capitalize' },
  errorText: { fontSize: 12, color: '#DC2626', fontWeight: '600' },
  addPhoneBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  addPhoneText: { fontSize: 13, fontWeight: '700', color: '#0F766E' },
  pinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#CCFBF1',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  pinBtnText: { fontSize: 12, fontWeight: '700', color: '#0F766E' },
  gpsText: { fontSize: 11.5, color: '#0F766E', fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  primarySaveBtn: {
    backgroundColor: '#0F766E',
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
  },
  primarySaveText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
