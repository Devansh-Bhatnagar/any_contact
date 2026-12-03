import React from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { ParsedContactDraft, ScannedContact } from '../../features/contacts/types';
import { Icon } from '../common/Icon';
import { useTheme } from '../../hooks/useTheme';
import { borderRadius, shadows } from '../../theme/spacing';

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
  const { colors } = useTheme();
  if (!existing || !incoming) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onSkip}>
      <View style={styles.overlay}>
        <View style={[styles.card, shadows.floating, { backgroundColor: colors.surface }]}>
          <View style={styles.header}>
            <Icon name="users" size={22} color={colors.primary} />
            <Text style={[styles.title, { color: colors.text }]}>Duplicate Phone Found</Text>
          </View>
          <Text style={[styles.sub, { color: colors.textSecondary }]}>
            {matchedPhone} already exists in your saved contacts.
          </Text>

          <View style={styles.compareGrid}>
            <View
              style={[
                styles.compareCol,
                { borderColor: colors.border, backgroundColor: colors.surfaceVariant },
              ]}
            >
              <Text style={[styles.colLabel, { color: colors.textTertiary }]}>EXISTING</Text>
              <Text style={[styles.colName, { color: colors.text }]} numberOfLines={1}>
                {existing.name || 'Unnamed'}
              </Text>
              {existing.company ? (
                <Text style={[styles.colMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {existing.company}
                </Text>
              ) : null}
              <Text style={[styles.colMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                {existing.phones.map((p) => p.number).join(', ')}
              </Text>
              {existing.emails[0] ? (
                <Text style={[styles.colMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {existing.emails[0].address}
                </Text>
              ) : null}
            </View>

            <View
              style={[
                styles.compareCol,
                { borderColor: colors.primary, backgroundColor: colors.primaryLight },
              ]}
            >
              <Text style={[styles.colLabel, { color: colors.primary }]}>NEW SCAN</Text>
              <Text style={[styles.colName, { color: colors.text }]} numberOfLines={1}>
                {incoming.name || 'Unnamed'}
              </Text>
              {incoming.company ? (
                <Text style={[styles.colMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {incoming.company}
                </Text>
              ) : null}
              <Text style={[styles.colMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                {incoming.phones.map((p) => p.number).join(', ')}
              </Text>
              {incoming.emails[0] ? (
                <Text style={[styles.colMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {incoming.emails[0].address}
                </Text>
              ) : null}
            </View>
          </View>

          <TouchableOpacity
            style={[styles.mergeBtn, { backgroundColor: colors.primary }]}
            onPress={onMerge}
            activeOpacity={0.8}
          >
            <Text style={styles.mergeText}>Merge (Recommended)</Text>
          </TouchableOpacity>

          <View style={styles.rowBtns}>
            <TouchableOpacity
              style={[styles.secBtn, { backgroundColor: colors.surfaceVariant }]}
              onPress={onKeepBoth}
            >
              <Text style={[styles.secText, { color: colors.text }]}>Keep Both</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secBtn, { backgroundColor: colors.surfaceVariant }]}
              onPress={onSkip}
            >
              <Text style={[styles.secText, { color: colors.text }]}>Skip</Text>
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
    backgroundColor: 'rgba(11, 17, 32, 0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    borderRadius: borderRadius.xl,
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
  },
  sub: {
    fontSize: 13.5,
  },
  compareGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  compareCol: {
    flex: 1,
    borderWidth: 1.5,
    borderRadius: borderRadius.md,
    padding: 12,
    gap: 4,
  },
  colLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  colName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  colMeta: {
    fontSize: 12,
  },
  mergeBtn: {
    paddingVertical: 14,
    borderRadius: borderRadius.md,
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
    paddingVertical: 12,
    borderRadius: borderRadius.md,
    alignItems: 'center',
  },
  secText: {
    fontWeight: '700',
    fontSize: 14,
  },
});
