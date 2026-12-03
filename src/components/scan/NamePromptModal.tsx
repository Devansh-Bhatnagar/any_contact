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
import { useTheme } from '../../hooks/useTheme';
import { borderRadius, shadows } from '../../theme/spacing';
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
  const { colors } = useTheme();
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
        <View style={[styles.card, shadows.floating, { backgroundColor: colors.surface }]}>
          <View style={styles.headerRow}>
            <View style={[styles.badge, { backgroundColor: colors.primaryLight }]}>
              <Icon name="phone" size={15} color={colors.primary} />
              <Text style={[styles.badgeText, { color: colors.primary }]}>
                {phoneNumber || 'Number found'}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Icon name="close" size={20} color={colors.textTertiary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.title, { color: colors.text }]}>Only a Number Found</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Choose 1 of 3 easy ways to label this contact (required to save):
          </Text>

          {initialPhotoUrl ? (
            <Image source={{ uri: initialPhotoUrl }} style={styles.previewImg} />
          ) : null}

          {mode === 'type' ? (
            <View style={styles.typeBox}>
              <TextInput
                style={[
                  styles.input,
                  {
                    borderColor: colors.primary,
                    color: colors.text,
                    backgroundColor: colors.surfaceVariant,
                  },
                ]}
                placeholder="Type person or shop name..."
                placeholderTextColor={colors.textTertiary}
                value={typedName}
                onChangeText={setTypedName}
                autoFocus
              />
              <View style={styles.typeActions}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: colors.surfaceVariant }]}
                  onPress={() => setMode('choose')}
                >
                  <Text style={[styles.secondaryText, { color: colors.textSecondary }]}>Back</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: colors.primary }]}
                  onPress={handleSubmitTyped}
                >
                  <Text style={styles.primaryText}>Use Name</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={styles.bigButtonsCol}>
              <TouchableOpacity
                style={[
                  styles.bigChoice,
                  { borderColor: colors.border, backgroundColor: colors.surfaceElevated },
                ]}
                onPress={() => setMode('type')}
                disabled={busy}
              >
                <View style={[styles.choiceIcon, { backgroundColor: `${colors.primary}18` }]}>
                  <Icon name="type" size={22} color={colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.choiceTitle, { color: colors.text }]}>1. Type Name</Text>
                  <Text style={[styles.choiceSub, { color: colors.textSecondary }]}>
                    Type the contact name on keyboard
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.bigChoice,
                  { borderColor: colors.border, backgroundColor: colors.surfaceElevated },
                ]}
                onPress={handleSpeakName}
                disabled={busy}
              >
                <View style={[styles.choiceIcon, { backgroundColor: `${colors.success}18` }]}>
                  <Icon name="mic" size={22} color={colors.success} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.choiceTitle, { color: colors.text }]}>2. Speak Name</Text>
                  <Text style={[styles.choiceSub, { color: colors.textSecondary }]}>
                    Say the name & the app writes it
                  </Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.bigChoice,
                  { borderColor: colors.border, backgroundColor: colors.surfaceElevated },
                ]}
                onPress={handlePhotoInPlaceOfName}
                disabled={busy}
              >
                <View style={[styles.choiceIcon, { backgroundColor: colors.bestieBackground }]}>
                  <Icon name="camera" size={22} color={colors.bestie} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.choiceTitle, { color: colors.text }]}>3. Add Photo</Text>
                  <Text style={[styles.choiceSub, { color: colors.textSecondary }]}>
                    Take or pick face photo instead of name
                  </Text>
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
    backgroundColor: 'rgba(11, 17, 32, 0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    borderRadius: borderRadius.xl,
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
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: borderRadius.md,
  },
  badgeText: {
    fontWeight: '700',
    fontSize: 13,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 13.5,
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
    borderRadius: borderRadius.lg,
    borderWidth: 1,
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
  },
  choiceSub: {
    fontSize: 12.5,
    marginTop: 2,
  },
  typeBox: {
    gap: 12,
    marginTop: 6,
  },
  input: {
    borderWidth: 1.5,
    borderRadius: borderRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  typeActions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: borderRadius.md,
    alignItems: 'center',
  },
  primaryText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryText: {
    fontWeight: '700',
    fontSize: 15,
  },
});
