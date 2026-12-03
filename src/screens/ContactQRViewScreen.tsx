import React, { useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Switch,
  Alert,
  Modal,
  NativeModules,
  Platform,
  StatusBar,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Icon } from '../components/common/Icon';
import { useTheme } from '../hooks/useTheme';
import { borderRadius, shadows } from '../theme/spacing';
import { ScannedContact } from '../features/contacts/types';
import { buildContactQrSvg } from '../features/qr/generate';
import { requestLegacyStorageWritePermission } from '../features/permissions/permissions';

const { ScanContactsModule } = NativeModules;

export const ContactQRViewScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 16);

  const contact: ScannedContact = route.params?.contact;
  const [hidePrivate, setHidePrivate] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const svgRef = useRef<any>(null);

  const qrData = useMemo(
    () => buildContactQrSvg(contact, !hidePrivate),
    [contact, hidePrivate]
  );

  const exportQrBase64 = (): Promise<string> => {
    return new Promise((resolve, reject) => {
      if (!svgRef.current || typeof svgRef.current.toDataURL !== 'function') {
        reject(new Error('QR image export unavailable'));
        return;
      }
      svgRef.current.toDataURL((dataUrl: string) => {
        if (!dataUrl) reject(new Error('Failed to render QR PNG'));
        else resolve(dataUrl);
      });
    });
  };

  const handleSaveToGallery = async () => {
    try {
      const storageOk = await requestLegacyStorageWritePermission();
      if (!storageOk) {
        Alert.alert('Storage Permission', 'Allow storage access to save the QR image to Gallery.');
        return;
      }
      const base64 = await exportQrBase64();
      if (Platform.OS === 'android' && ScanContactsModule?.saveBase64ImageToGallery) {
        const safeName = `${(contact.name || 'contact').replace(/[^a-z0-9]/gi, '_')}_QR.png`;
        await ScanContactsModule.saveBase64ImageToGallery(base64, safeName);
        Alert.alert('Saved to Gallery', 'QR code saved to Pictures/ScanContacts.');
      }
    } catch (err: any) {
      Alert.alert('Save Error', err?.message || 'Could not save QR image.');
    }
  };

  const handleShareQr = async () => {
    try {
      const base64 = await exportQrBase64();
      if (Platform.OS === 'android' && ScanContactsModule?.shareBase64Image) {
        await ScanContactsModule.shareBase64Image(
          base64,
          `${contact.name || contact.company || 'Contact'} - Scan to Save`
        );
      }
    } catch (err: any) {
      Alert.alert('Share Error', err?.message || 'Could not share QR image.');
    }
  };

  const renderQrSvg = (boxSize: number) => (
    <Svg
      ref={!fullScreen ? svgRef : undefined}
      width={boxSize}
      height={boxSize}
      viewBox={`-2 -2 ${qrData.size + 4} ${qrData.size + 4}`}
    >
      <Rect
        x={-2}
        y={-2}
        width={qrData.size + 4}
        height={qrData.size + 4}
        fill="#FFFFFF"
      />
      <Path d={qrData.pathData} fill="#0F172A" />
    </Svg>
  );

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
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Icon name="arrow-left" size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>
          Contact QR Code (vCard 3.0)
        </Text>
        <View style={{ width: 34 }} />
      </View>

      <View style={styles.body}>
        <View
          style={[
            styles.qrCard,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.contactName, { color: colors.text }]}>
            {contact.name || contact.company || 'Contact'}
          </Text>
          <Text style={[styles.contactPhone, { color: colors.primary }]}>
            {contact.phones[0]?.number || ''}
          </Text>

          <View style={[styles.qrWrap, { borderColor: colors.primaryLight }]}>
            {renderQrSvg(230)}
          </View>

          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            Anyone can scan this QR with their camera to save this contact instantly.
          </Text>
        </View>

        <View
          style={[
            styles.privacyCard,
            shadows.subtle,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.privacyTitle, { color: colors.text }]}>
              Hide Private Fields
            </Text>
            <Text style={[styles.privacySub, { color: colors.textSecondary }]}>
              Share only name, company & primary number (omit email, address, notes)
            </Text>
          </View>
          <Switch
            value={hidePrivate}
            onValueChange={setHidePrivate}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.actionsCol}>
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={() => setFullScreen(true)}
          >
            <Icon name="qr-code" size={20} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>Show Full Screen</Text>
          </TouchableOpacity>

          <View style={styles.rowBtns}>
            <TouchableOpacity
              style={[
                styles.secBtn,
                { backgroundColor: colors.primaryLight, borderColor: colors.primary },
              ]}
              onPress={handleShareQr}
            >
              <Icon name="share" size={18} color={colors.primary} />
              <Text style={[styles.secBtnText, { color: colors.primary }]}>Share Image</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.secBtn,
                { backgroundColor: colors.primaryLight, borderColor: colors.primary },
              ]}
              onPress={handleSaveToGallery}
            >
              <Icon name="download" size={18} color={colors.primary} />
              <Text style={[styles.secBtnText, { color: colors.primary }]}>Save to Gallery</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <Modal visible={fullScreen} animationType="fade" onRequestClose={() => setFullScreen(false)}>
        <View style={[styles.fullScreenWrap, { backgroundColor: colors.primary }]}>
          <TouchableOpacity style={styles.closeFull} onPress={() => setFullScreen(false)}>
            <Icon name="close" size={26} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.fullName}>{contact.name || contact.company || 'Contact'}</Text>
          <View style={styles.fullQrBox}>{renderQrSvg(300)}</View>
          <Text style={styles.fullHint}>vCard 3.0 • Scan to Save</Text>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  body: { flex: 1, padding: 20, gap: 16 },
  qrCard: {
    borderRadius: borderRadius.xxl,
    padding: 22,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
  },
  contactName: { fontSize: 20, fontWeight: '800' },
  contactPhone: { fontSize: 14, fontWeight: '600' },
  qrWrap: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: borderRadius.lg,
    borderWidth: 2,
    marginVertical: 8,
  },
  hint: { fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  privacyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    padding: 14,
    gap: 12,
    borderWidth: 1,
  },
  privacyTitle: { fontSize: 14.5, fontWeight: '700' },
  privacySub: { fontSize: 12, marginTop: 2 },
  actionsCol: { gap: 10 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: borderRadius.lg,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '700' },
  rowBtns: { flexDirection: 'row', gap: 10 },
  secBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1.5,
    paddingVertical: 13,
    borderRadius: borderRadius.md,
  },
  secBtnText: { fontSize: 14, fontWeight: '700' },
  fullScreenWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 18,
  },
  closeFull: { position: 'absolute', top: 48, right: 20, padding: 8 },
  fullName: { color: '#FFFFFF', fontSize: 24, fontWeight: '800' },
  fullQrBox: { backgroundColor: '#FFFFFF', padding: 18, borderRadius: 24 },
  fullHint: { color: '#DBEAFE', fontSize: 14, fontWeight: '600' },
});
