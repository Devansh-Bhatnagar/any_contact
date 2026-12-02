import React from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { ParsedContactDraft, ScannedContact } from '../../features/contacts/types';
import { Icon } from '../common/Icon';

interface DuplicateMergeModalProps {
  visible: boolean;
  existing: ScannedContact | null;
  incoming: ParsedContactDraft | null;
  matchedPhone: string;
  onMerge: () => void;
  onKeepBoth: () => void;
  onSkip: () => void;
}

export const DuplicateMergeModal: React.FC<DuplicateMergeModalProps> = ({
  visible,
  existing,
  incoming,
  matchedPhone,
  onMerge,
  onKeepBoth,
  onSkip,
}) => {
  if (!existing || !incoming) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onSkip}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Icon name="users" size={22} color="#0F766E" />
            <Text style={styles.title}>Duplicate Phone Found</Text>
          </View>
          <Text style={styles.sub}>
            {matchedPhone} already exists in your saved contacts.
          </Text>

          <View style={styles.compareGrid}>
            <View style={styles.compareCol}>
              <Text style={styles.colLabel}>EXISTING</Text>
              <Text style={styles.colName} numberOfLines={1}>
                {existing.name || 'Unnamed'}
              </Text>
              {existing.company ? (
                <Text style={styles.colMeta} numberOfLines={1}>
                  {existing.company}
                </Text>
              ) : null}
              <Text style={styles.colMeta} numberOfLines={1}>
                {existing.phones.map((p) => p.number).join(', ')}
              </Text>
              {existing.emails[0] ? (
                <Text style={styles.colMeta} numberOfLines={1}>
                  {existing.emails[0].address}
                </Text>
              ) : null}
            </View>

            <View style={[styles.compareCol, { borderColor: '#14B8A6' }]}>
              <Text style={[styles.colLabel, { color: '#0F766E' }]}>NEW SCAN</Text>
              <Text style={styles.colName} numberOfLines={1}>
                {incoming.name || 'Unnamed'}
              </Text>
              {incoming.company ? (
                <Text style={styles.colMeta} numberOfLines={1}>
                  {incoming.company}
                </Text>
              ) : null}
              <Text style={styles.colMeta} numberOfLines={1}>
                {incoming.phones.map((p) => p.number).join(', ')}
              </Text>
              {incoming.emails[0] ? (
                <Text style={styles.colMeta} numberOfLines={1}>
                  {incoming.emails[0].address}
                </Text>
              ) : null}
            </View>
          </View>

          <TouchableOpacity style={styles.mergeBtn} onPress={onMerge} activeOpacity={0.8}>
            <Text style={styles.mergeText}>Merge (Recommended)</Text>
          </TouchableOpacity>

          <View style={styles.rowBtns}>
            <TouchableOpacity style={styles.secBtn} onPress={onKeepBoth}>
              <Text style={styles.secText}>Keep Both</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secBtn} onPress={onSkip}>
              <Text style={styles.secText}>Skip</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 20,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  sub: {
    fontSize: 13.5,
    color: '#475569',
  },
  compareGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  compareCol: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    gap: 4,
    backgroundColor: '#F8FAFC',
  },
  colLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
  },
  colName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  colMeta: {
    fontSize: 12,
    color: '#475569',
  },
  mergeBtn: {
    backgroundColor: '#0F766E',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  mergeText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  rowBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  secBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
  },
  secText: {
    color: '#334155',
    fontWeight: '700',
    fontSize: 14,
  },
});
