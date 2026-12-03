import React from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Icon } from '../common/Icon';
import { useTheme } from '../../hooks/useTheme';
import { borderRadius, shadows } from '../../theme/spacing';
import en from '../../i18n/en.json';
import te from '../../i18n/te.json';

interface ContactsPermissionExplainerModalProps {
  visible: boolean;
  onAllow: () => void;
  onLater: () => void;
}

export const ContactsPermissionExplainerModal: React.FC<
  ContactsPermissionExplainerModalProps
> = ({ visible, onAllow, onLater }) => {
  const { colors } = useTheme();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onLater}>
      <View style={styles.overlay}>
        <View style={[styles.card, shadows.floating, { backgroundColor: colors.surface }]}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primaryLight }]}>
            <Icon name="shield" size={28} color={colors.primary} />
          </View>

          <Text style={[styles.title, { color: colors.text }]}>{en.permissions.contactsTitle}</Text>
          <Text style={[styles.teTitle, { color: colors.primary }]}>
            {te.permissions.contactsTitle}
          </Text>

          <Text style={[styles.body, { color: colors.textSecondary }]}>
            {en.permissions.contactsBody}
          </Text>
          <View
            style={[
              styles.teBox,
              { backgroundColor: colors.primaryLight, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.teBody, { color: colors.text }]}>
              {te.permissions.contactsBody}
            </Text>
          </View>

          <TouchableOpacity
            style={[styles.allowBtn, { backgroundColor: colors.primary }]}
            onPress={onAllow}
            activeOpacity={0.85}
          >
            <Text style={styles.allowText}>
              {en.permissions.allowBtn} / {te.permissions.allowBtn}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.laterBtn} onPress={onLater} activeOpacity={0.7}>
            <Text style={[styles.laterText, { color: colors.textTertiary }]}>
              {en.permissions.laterBtn}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(11, 17, 32, 0.68)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    borderRadius: borderRadius.xl,
    padding: 22,
    gap: 10,
  },
  iconCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  teTitle: {
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  body: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  teBox: {
    padding: 12,
    borderRadius: borderRadius.md,
    borderWidth: 1,
  },
  teBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  allowBtn: {
    paddingVertical: 14,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    marginTop: 6,
  },
  allowText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  laterBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  laterText: {
    fontWeight: '600',
    fontSize: 13,
  },
});
