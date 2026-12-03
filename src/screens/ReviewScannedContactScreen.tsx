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
import { useTheme } from '../hooks/useTheme';
import { borderRadius, shadows } from '../theme/spacing';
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
  const { colors, isDark } = useTheme();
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

  const inputThemed = [
    styles.input,
    {
      borderColor: colors.border,
      color: colors.text,
      backgroundColor: colors.surfaceVariant,
    },
  ];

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
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Icon name="arrow-left" size={22} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: colors.text }]}>
            {existingId ? 'Edit Contact' : 'Review & Save Contact'}
          </Text>
          <Text style={[styles.headerSub, { color: colors.primary }]}>
            Source: {initialDraft.source.toUpperCase()}
            {initialDraft.ocrEngine !== 'none' ? ` • ${initialDraft.ocrEngine.toUpperCase()} OCR` : ''}
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.saveHeaderBtn,
            { backgroundColor: colors.primary },
            saving && { opacity: 0.6 },
          ]}
          onPress={handleSave}
          disabled={saving}
        >
          <Text style={styles.saveHeaderText}>{saving ? 'Saving...' : 'Save'}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {scannedImageUri ? (
          <View
            style={[
              styles.cardPreviewWrap,
              shadows.subtle,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Image source={{ uri: scannedImageUri }} style={styles.cardPreview} resizeMode="cover" />
            <Text style={[styles.cardPrivacyNote, { color: colors.primary }]}>
              Card photo stays private on your phone
            </Text>
          </View>
        ) : null}

        {/* Type Tag + Profile Photo */}
        <View
          style={[
            styles.sectionCard,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.typeRow}>
            <TouchableOpacity
              style={[
                styles.typeChip,
                {
                  borderColor: colors.primary,
                  backgroundColor: type === 'personal' ? colors.primary : colors.primaryLight,
                },
              ]}
              onPress={() => setType('personal')}
            >
              <Icon
                name="user"
                size={16}
                color={type === 'personal' ? '#FFFFFF' : colors.primary}
              />
              <Text
                style={[
                  styles.typeText,
                  { color: type === 'personal' ? '#FFFFFF' : colors.primary },
                ]}
              >
                Personal
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.typeChip,
                {
                  borderColor: colors.primary,
                  backgroundColor: type === 'business' ? colors.primary : colors.primaryLight,
                },
              ]}
              onPress={() => setType('business')}
            >
              <Icon
                name="briefcase"
                size={16}
                color={type === 'business' ? '#FFFFFF' : colors.primary}
              />
              <Text
                style={[
                  styles.typeText,
                  { color: type === 'business' ? '#FFFFFF' : colors.primary },
                ]}
              >
                Business
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity style={styles.photoRow} onPress={handlePhotoAction}>
            {photoUrl ? (
              <Image source={{ uri: photoUrl }} style={styles.avatarImg} />
            ) : (
              <View style={[styles.avatarPlaceholder, { backgroundColor: colors.primaryLight }]}>
                <Icon name="camera" size={22} color={colors.primary} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={[styles.photoTitle, { color: colors.text }]}>
                {photoUrl ? 'Change Profile Photo' : 'Add Face / Profile Photo'}
              </Text>
              <Text style={[styles.photoSub, { color: colors.textSecondary }]}>
                Helps recognize family & friends easily (~200 KB)
              </Text>
            </View>
            <Icon name="chevron-right" size={18} color={colors.textTertiary} />
          </TouchableOpacity>
        </View>

        {/* Name + 3 Ways Trigger */}
        <View
          style={[
            styles.sectionCard,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.labelRow}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Name</Text>
            <TouchableOpacity onPress={() => setShowNamePrompt(true)}>
              <Text style={[styles.threeWaysLink, { color: colors.primary }]}>
                Type / Speak / Photo
              </Text>
            </TouchableOpacity>
          </View>
          <TextInput
            style={inputThemed}
            value={name}
            onChangeText={(v) => {
              setName(v);
              setNameSource('typed');
            }}
            placeholder="Full Name (or add photo)"
            placeholderTextColor={colors.textTertiary}
          />

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Phone Numbers *</Text>
          {phones.map((p, idx) => {
            const valid = phoneValidations[idx]?.valid;
            return (
              <View key={idx} style={styles.phoneRow}>
                <TextInput
                  style={[
                    ...inputThemed,
                    { flex: 1 },
                    !valid && {
                      borderColor: colors.error,
                      backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
                    },
                  ]}
                  value={p.number}
                  keyboardType="phone-pad"
                  onChangeText={(txt) => {
                    const next = [...phones];
                    next[idx] = { ...next[idx], number: txt };
                    setPhones(next);
                  }}
                  placeholder="+91 98480 12345"
                  placeholderTextColor={colors.textTertiary}
                />
                <TouchableOpacity
                  style={[
                    styles.labelPill,
                    { backgroundColor: colors.primaryLight, borderColor: colors.border },
                  ]}
                  onPress={() => {
                    const order: PhoneLabel[] = ['mobile', 'work', 'home', 'other'];
                    const nextLabel = order[(order.indexOf(p.label) + 1) % order.length];
                    const next = [...phones];
                    next[idx] = { ...next[idx], label: nextLabel };
                    setPhones(next);
                  }}
                >
                  <Text style={[styles.labelPillText, { color: colors.primary }]}>{p.label}</Text>
                </TouchableOpacity>
                {phones.length > 1 ? (
                  <TouchableOpacity
                    onPress={() => setPhones(phones.filter((_, i) => i !== idx))}
                    style={{ padding: 6 }}
                  >
                    <Icon name="trash" size={18} color={colors.error} />
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
          {hasInvalidPhone ? (
            <Text style={[styles.errorText, { color: colors.error }]}>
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
              <Icon name="plus" size={16} color={colors.primary} />
              <Text style={[styles.addPhoneText, { color: colors.primary }]}>
                Add Another Number
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Business & Contact Details */}
        <View
          style={[
            styles.sectionCard,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            Company / Shop Name
          </Text>
          <TextInput
            style={inputThemed}
            value={company}
            onChangeText={setCompany}
            placeholder="Company or shop name"
            placeholderTextColor={colors.textTertiary}
          />

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            Designation / Role
          </Text>
          <TextInput
            style={inputThemed}
            value={designation}
            onChangeText={setDesignation}
            placeholder="Founder, Manager, Proprietor..."
            placeholderTextColor={colors.textTertiary}
          />

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Email</Text>
          <TextInput
            style={inputThemed}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            placeholder="name@company.com"
            placeholderTextColor={colors.textTertiary}
          />

          <View style={styles.labelRow}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              Address / Shop Location
            </Text>
            <TouchableOpacity
              style={[styles.pinBtn, { backgroundColor: colors.primaryLight }]}
              onPress={handlePinLocation}
            >
              <Icon name="map-pin" size={14} color={colors.primary} />
              <Text style={[styles.pinBtnText, { color: colors.primary }]}>Pin GPS</Text>
            </TouchableOpacity>
          </View>
          <TextInput
            style={[...inputThemed, styles.multiline]}
            value={addressText}
            onChangeText={setAddressText}
            placeholder="Shop no, street, area, pincode"
            placeholderTextColor={colors.textTertiary}
            multiline
          />
          {lat !== undefined && lng !== undefined ? (
            <Text style={[styles.gpsText, { color: colors.primary }]}>
              Pinned Coordinates: {lat.toFixed(5)}, {lng.toFixed(5)}
            </Text>
          ) : null}

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            Website / Social Link
          </Text>
          <TextInput
            style={inputThemed}
            value={website}
            onChangeText={setWebsite}
            autoCapitalize="none"
            placeholder="https://..."
            placeholderTextColor={colors.textTertiary}
          />

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Notes</Text>
          <TextInput
            style={[...inputThemed, styles.multiline]}
            value={notes}
            onChangeText={setNotes}
            placeholder="Any extra notes..."
            placeholderTextColor={colors.textTertiary}
            multiline
          />
        </View>

        {!existingId ? (
          <View
            style={[
              styles.sectionCard,
              styles.switchRow,
              shadows.subtle,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.photoTitle, { color: colors.text }]}>
                Also Save to Phone Contacts
              </Text>
              <Text style={[styles.photoSub, { color: colors.textSecondary }]}>
                Write back to Android Contacts app too
              </Text>
            </View>
            <Switch
              value={saveToPhoneApp}
              onValueChange={setSaveToPhoneApp}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
        ) : null}

        <TouchableOpacity
          style={[
            styles.primarySaveBtn,
            { backgroundColor: colors.primary },
            saving && { opacity: 0.6 },
          ]}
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
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  iconBtn: { padding: 6 },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  headerSub: { fontSize: 11.5, fontWeight: '600' },
  saveHeaderBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
  },
  saveHeaderText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 40 },
  cardPreviewWrap: {
    borderRadius: borderRadius.lg,
    padding: 10,
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
  },
  cardPreview: { width: '100%', height: 150, borderRadius: borderRadius.md },
  cardPrivacyNote: { fontSize: 11.5, fontWeight: '600' },
  sectionCard: {
    borderRadius: borderRadius.lg,
    padding: 16,
    gap: 10,
    borderWidth: 1,
  },
  typeRow: { flexDirection: 'row', gap: 10 },
  typeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
  },
  typeText: { fontSize: 14, fontWeight: '700' },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 4 },
  avatarImg: { width: 54, height: 54, borderRadius: 27 },
  avatarPlaceholder: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoTitle: { fontSize: 14.5, fontWeight: '700' },
  photoSub: { fontSize: 12, marginTop: 2 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fieldLabel: { fontSize: 12.5, fontWeight: '700', marginTop: 4 },
  threeWaysLink: { fontSize: 12.5, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  multiline: { minHeight: 68, textAlignVertical: 'top' },
  phoneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  labelPill: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  labelPillText: { fontSize: 12, fontWeight: '700', textTransform: 'capitalize' },
  errorText: { fontSize: 12, fontWeight: '600' },
  addPhoneBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  addPhoneText: { fontSize: 13, fontWeight: '700' },
  pinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  pinBtnText: { fontSize: 12, fontWeight: '700' },
  gpsText: { fontSize: 11.5, fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  primarySaveBtn: {
    paddingVertical: 16,
    borderRadius: borderRadius.lg,
    alignItems: 'center',
  },
  primarySaveText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
