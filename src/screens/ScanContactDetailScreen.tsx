import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Image,
  Linking,
  Alert,
  Platform,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { Icon } from '../components/common/Icon';
import { ScannedContact } from '../features/contacts/types';
import { ScannedContactsRepository } from '../features/contacts/repository';
import { formatPhoneForDisplay } from '../features/parser/phoneUtils';
import { runSyncNow } from '../features/sync/syncEngine';

export const ScanContactDetailScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const contactId: string = route.params?.contactId;
  const [contact, setContact] = useState<ScannedContact | null>(null);

  useEffect(() => {
    if (isFocused && contactId) {
      ScannedContactsRepository.getById(contactId).then(setContact);
    }
  }, [isFocused, contactId]);

  if (!contact) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Loading contact...</Text>
      </View>
    );
  }

  const primaryPhone = contact.phones[0]?.number || '';

  const handleDelete = () => {
    Alert.alert('Delete Contact', `Delete ${contact.name || primaryPhone}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await ScannedContactsRepository.softDelete(contact.id);
          runSyncNow().catch(() => undefined);
          navigation.goBack();
        },
      },
    ]);
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: topPadding + 8 }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Icon name="arrow-left" size={22} color="#0F172A" />
        </TouchableOpacity>
        <View style={styles.syncBadge}>
          <Icon
            name={contact.syncStatus === 'synced' ? 'check-circle' : 'clock'}
            size={14}
            color={contact.syncStatus === 'synced' ? '#059669' : '#D97706'}
          />
          <Text
            style={[
              styles.syncText,
              { color: contact.syncStatus === 'synced' ? '#059669' : '#D97706' },
            ]}
          >
            {contact.syncStatus === 'synced' ? 'Synced' : 'Pending backup'}
          </Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() =>
              navigation.navigate('ReviewScannedContact', {
                existingId: contact.id,
                draft: {
                  name: contact.name,
                  nameSource: contact.nameSource,
                  type: contact.type,
                  photoUrl: contact.photoUrl,
                  phones: contact.phones,
                  emails: contact.emails,
                  company: contact.company || '',
                  designation: contact.designation || '',
                  address: contact.address || {},
                  links: contact.links || [],
                  tags: contact.tags || [],
                  notes: contact.notes || '',
                  source: contact.source,
                  ocrEngine: contact.ocrEngine || 'none',
                  rawText: '',
                  confidence: 1,
                },
              })
            }
            style={{ padding: 6 }}
          >
            <Icon name="edit" size={20} color="#0F766E" />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleDelete} style={{ padding: 6 }}>
            <Icon name="trash" size={20} color="#EF4444" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.heroCard}>
          {contact.photoUrl ? (
            <Image source={{ uri: contact.photoUrl }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarFallback}>
              <Text style={styles.avatarInitial}>
                {(contact.name || contact.company || '?').charAt(0).toUpperCase()}
              </Text>
            </View>
          )}
          <Text style={styles.name}>{contact.name || contact.company || 'Unnamed Contact'}</Text>
          {contact.designation || contact.company ? (
            <Text style={styles.role}>
              {[contact.designation, contact.company].filter(Boolean).join(' • ')}
            </Text>
          ) : null}

          <View style={styles.tagRow}>
            <View style={styles.tagChip}>
              <Text style={styles.tagText}>
                {contact.type === 'personal' ? 'Personal' : 'Business'}
              </Text>
            </View>
            <View style={styles.tagChip}>
              <Text style={styles.tagText}>Via {contact.source}</Text>
            </View>
          </View>

          <View style={styles.quickRow}>
            <TouchableOpacity
              style={styles.quickBtn}
              onPress={() => primaryPhone && Linking.openURL(`tel:${primaryPhone}`)}
            >
              <Icon name="phone" size={20} color="#FFFFFF" />
              <Text style={styles.quickBtnText}>Call</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.quickBtn, { backgroundColor: '#16A34A' }]}
              onPress={() =>
                primaryPhone &&
                Linking.openURL(`https://wa.me/${primaryPhone.replace(/\D/g, '')}`)
              }
            >
              <Icon name="message" size={20} color="#FFFFFF" />
              <Text style={styles.quickBtnText}>WhatsApp</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.quickBtn, { backgroundColor: '#0284C7' }]}
              onPress={() => navigation.navigate('ContactQRView', { contact })}
            >
              <Icon name="qr-code" size={20} color="#FFFFFF" />
              <Text style={styles.quickBtnText}>QR Code</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.infoCard}>
          <Text style={styles.sectionTitle}>Phone Numbers</Text>
          {contact.phones.map((p, idx) => (
            <TouchableOpacity
              key={idx}
              style={styles.infoRow}
              onPress={() => Linking.openURL(`tel:${p.number}`)}
            >
              <Icon name="phone" size={18} color="#0F766E" />
              <View style={{ flex: 1 }}>
                <Text style={styles.infoVal}>{formatPhoneForDisplay(p.number)}</Text>
                <Text style={styles.infoSub}>
                  {p.label.toUpperCase()}
                  {p.primary ? ' • Primary' : ''}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {contact.emails.length > 0 || contact.address?.text || contact.links.length > 0 ? (
          <View style={styles.infoCard}>
            <Text style={styles.sectionTitle}>Details</Text>
            {contact.emails.map((e, idx) => (
              <TouchableOpacity
                key={idx}
                style={styles.infoRow}
                onPress={() => Linking.openURL(`mailto:${e.address}`)}
              >
                <Icon name="mail" size={18} color="#0F766E" />
                <Text style={styles.infoVal}>{e.address}</Text>
              </TouchableOpacity>
            ))}

            {contact.address?.text ? (
              <TouchableOpacity
                style={styles.infoRow}
                onPress={() => {
                  const q =
                    contact.address?.lat && contact.address?.lng
                      ? `${contact.address.lat},${contact.address.lng}`
                      : encodeURIComponent(contact.address?.text || '');
                  Linking.openURL(`https://maps.google.com/?q=${q}`);
                }}
              >
                <Icon name="map-pin" size={18} color="#0F766E" />
                <Text style={[styles.infoVal, { flex: 1 }]}>{contact.address.text}</Text>
              </TouchableOpacity>
            ) : null}

            {contact.links.map((l, idx) => (
              <TouchableOpacity
                key={idx}
                style={styles.infoRow}
                onPress={() => Linking.openURL(l.url)}
              >
                <Icon name="globe" size={18} color="#0F766E" />
                <Text style={[styles.infoVal, { color: '#0284C7', flex: 1 }]}>{l.url}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        {contact.notes ? (
          <View style={styles.infoCard}>
            <Text style={styles.sectionTitle}>Notes</Text>
            <Text style={styles.notesText}>{contact.notes}</Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  emptyWrap: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyText: { fontSize: 15, color: '#64748B' },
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
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  syncText: { fontSize: 12, fontWeight: '700' },
  headerActions: { flexDirection: 'row', gap: 4 },
  scrollContent: { padding: 16, gap: 14 },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 20,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  avatar: { width: 84, height: 84, borderRadius: 42 },
  avatarFallback: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { fontSize: 34, fontWeight: '800', color: '#0F766E' },
  name: { fontSize: 21, fontWeight: '800', color: '#0F172A', textAlign: 'center' },
  role: { fontSize: 14, color: '#475569', textAlign: 'center' },
  tagRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  tagChip: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 10,
  },
  tagText: { fontSize: 11.5, fontWeight: '700', color: '#0F766E', textTransform: 'capitalize' },
  quickRow: { flexDirection: 'row', gap: 10, marginTop: 10, width: '100%' },
  quickBtn: {
    flex: 1,
    backgroundColor: '#0F766E',
    paddingVertical: 11,
    borderRadius: 14,
    alignItems: 'center',
    gap: 4,
  },
  quickBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  infoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionTitle: { fontSize: 13, fontWeight: '800', color: '#64748B', textTransform: 'uppercase' },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  infoVal: { fontSize: 15, fontWeight: '600', color: '#0F172A' },
  infoSub: { fontSize: 11.5, color: '#64748B', marginTop: 1 },
  notesText: { fontSize: 14, color: '#334155', lineHeight: 20 },
});
