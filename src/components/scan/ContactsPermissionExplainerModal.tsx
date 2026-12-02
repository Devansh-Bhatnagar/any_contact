import React from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Icon } from '../common/Icon';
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
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onLater}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Icon name="shield" size={28} color="#0F766E" />
          </View>

          <Text style={styles.title}>{en.permissions.contactsTitle}</Text>
          <Text style={styles.teTitle}>{te.permissions.contactsTitle}</Text>

          <Text style={styles.body}>{en.permissions.contactsBody}</Text>
          <View style={styles.teBox}>
            <Text style={styles.teBody}>{te.permissions.contactsBody}</Text>
          </View>

          <TouchableOpacity style={styles.allowBtn} onPress={onAllow} activeOpacity={0.85}>
            <Text style={styles.allowText}>
              {en.permissions.allowBtn} / {te.permissions.allowBtn}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.laterBtn} onPress={onLater} activeOpacity={0.7}>
            <Text style={styles.laterText}>{en.permissions.laterBtn}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 22,
    gap: 10,
  },
  iconCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
  },
  teTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F766E',
    textAlign: 'center',
  },
  body: {
    fontSize: 13.5,
    color: '#334155',
    lineHeight: 19,
  },
  teBox: {
    backgroundColor: '#F0FDFA',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  teBody: {
    fontSize: 13,
    color: '#115E59',
    lineHeight: 19,
  },
  allowBtn: {
    backgroundColor: '#0F766E',
    paddingVertical: 14,
    borderRadius: 14,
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
    color: '#64748B',
    fontWeight: '600',
    fontSize: 13,
  },
});
