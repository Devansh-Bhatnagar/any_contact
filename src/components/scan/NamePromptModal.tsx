import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  Image,
} from 'react-native';
import { Icon } from '../common/Icon';
import { NameSource } from '../../features/contacts/types';
import { startVoiceSpeechInput } from '../../features/capture/intake';
import {
  captureProfilePhotoWithCamera,
  compressAndCachePhoto,
  pickPhotoFromGallery,
} from '../../features/contacts/photo';
import {
  requestCameraPermission,
  requestMicrophonePermission,
} from '../../features/permissions/permissions';

interface NamePromptModalProps {
  visible: boolean;
  phoneNumber: string;
  initialPhotoUrl?: string;
  onClose: () => void;
  onResolved: (result: {
    name?: string;
    nameSource: NameSource;
    photoUrl?: string;
  }) => void;
}

export const NamePromptModal: React.FC<NamePromptModalProps> = ({
  visible,
  phoneNumber,
  initialPhotoUrl,
  onClose,
  onResolved,
}) => {
  const [mode, setMode] = useState<'choose' | 'type'>('choose');
  const [typedName, setTypedName] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSpeakName = async () => {
    try {
      const ok = await requestMicrophonePermission();
      if (!ok) {
        Alert.alert('Permission Needed', 'Please allow microphone access to speak the name.');
        return;
      }
      setBusy(true);
      const spoken = await startVoiceSpeechInput('en-IN', 'Speak the person or shop name');
      if (spoken && spoken.trim()) {
        onResolved({ name: spoken.trim(), nameSource: 'voice' });
        setMode('choose');
      }
    } catch (err: any) {
      Alert.alert('Voice Input', err?.message || 'Could not capture voice.');
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoInPlaceOfName = () => {
    Alert.alert('Add Person Photo', 'Use a photo in place of a name:', [
      {
        text: 'Take Photo',
        onPress: async () => {
          try {
            const ok = await requestCameraPermission();
            if (!ok) return;
            setBusy(true);
            const rawUri = await captureProfilePhotoWithCamera();
            if (rawUri) {
              const compressed = await compressAndCachePhoto(rawUri);
              onResolved({ nameSource: 'photo', photoUrl: compressed.uri });
            }
          } catch (err: any) {
            Alert.alert('Photo Error', err?.message || 'Could not take photo.');
          } finally {
            setBusy(false);
          }
        },
      },
      {
        text: 'Pick from Gallery',
        onPress: async () => {
          try {
            setBusy(true);
            const rawUri = await pickPhotoFromGallery();
            if (rawUri) {
              const compressed = await compressAndCachePhoto(rawUri);
              onResolved({ nameSource: 'photo', photoUrl: compressed.uri });
            }
          } catch (err: any) {
            Alert.alert('Photo Error', err?.message || 'Could not pick photo.');
          } finally {
            setBusy(false);
          }
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleSubmitTyped = () => {
    if (!typedName.trim()) {
      Alert.alert('Name Required', 'Please enter a name, speak it, or add a photo.');
      return;
    }
    onResolved({ name: typedName.trim(), nameSource: 'typed' });
    setTypedName('');
    setMode('choose');
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.badge}>
              <Icon name="phone" size={16} color="#0F766E" />
              <Text style={styles.badgeText}>{phoneNumber || 'Number found'}</Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Icon name="close" size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          <Text style={styles.title}>Only a Number Found</Text>
          <Text style={styles.subtitle}>
            Choose 1 of 3 easy ways to label this contact (required to save):
          </Text>

          {initialPhotoUrl ? (
            <Image source={{ uri: initialPhotoUrl }} style={styles.previewImg} />
          ) : null}

          {mode === 'type' ? (
            <View style={styles.typeBox}>
              <TextInput
                style={styles.input}
                placeholder="Type person or shop name..."
                placeholderTextColor="#94A3B8"
                value={typedName}
                onChangeText={setTypedName}
                autoFocus
              />
              <View style={styles.typeActions}>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.secondaryBtn]}
                  onPress={() => setMode('choose')}
                >
                  <Text style={styles.secondaryText}>Back</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, styles.primaryBtn]}
                  onPress={handleSubmitTyped}
                >
                  <Text style={styles.primaryText}>Use Name</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={styles.bigButtonsCol}>
              <TouchableOpacity
                style={[styles.bigChoice, { borderColor: '#0F766E' }]}
                onPress={() => setMode('type')}
                disabled={busy}
              >
                <View style={[styles.choiceIcon, { backgroundColor: '#CCFBF1' }]}>
                  <Icon name="type" size={22} color="#0F766E" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>1. Type Name</Text>
                  <Text style={styles.choiceSub}>Type the contact name on keyboard</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.bigChoice, { borderColor: '#14B8A6' }]}
                onPress={handleSpeakName}
                disabled={busy}
              >
                <View style={[styles.choiceIcon, { backgroundColor: '#D1FAE5' }]}>
                  <Icon name="mic" size={22} color="#059669" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>2. Speak Name</Text>
                  <Text style={styles.choiceSub}>Say the name & the app writes it</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.bigChoice, { borderColor: '#EAB308' }]}
                onPress={handlePhotoInPlaceOfName}
                disabled={busy}
              >
                <View style={[styles.choiceIcon, { backgroundColor: '#FEF9C3' }]}>
                  <Icon name="camera" size={22} color="#CA8A04" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>3. Add Photo</Text>
                  <Text style={styles.choiceSub}>Take or pick face photo instead of name</Text>
                </View>
              </TouchableOpacity>
            </View>
          )}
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
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  badgeText: {
    color: '#0F766E',
    fontWeight: '700',
    fontSize: 13,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 13.5,
    color: '#475569',
    lineHeight: 19,
  },
  previewImg: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignSelf: 'center',
  },
  bigButtonsCol: {
    gap: 10,
    marginTop: 4,
  },
  bigChoice: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    backgroundColor: '#FFFFFF',
    gap: 12,
  },
  choiceIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  choiceSub: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
  },
  typeBox: {
    gap: 12,
    marginTop: 6,
  },
  input: {
    borderWidth: 1.5,
    borderColor: '#0F766E',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: '#0F172A',
  },
  typeActions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  primaryBtn: {
    backgroundColor: '#0F766E',
  },
  primaryText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryBtn: {
    backgroundColor: '#F1F5F9',
  },
  secondaryText: {
    color: '#334155',
    fontWeight: '700',
    fontSize: 15,
  },
});
