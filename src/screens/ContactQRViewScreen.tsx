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
import { ScannedContact } from '../features/contacts/types';
import { buildContactQrSvg } from '../features/qr/generate';

const { ScanContactsModule } = NativeModules;

export const ContactQRViewScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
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
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: topPadding + 8 }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Icon name="arrow-left" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Contact QR Code (vCard 3.0)</Text>
        <View style={{ width: 34 }} />
      </View>

      <View style={styles.body}>
        <View style={styles.qrCard}>
          <Text style={styles.contactName}>{contact.name || contact.company || 'Contact'}</Text>
          <Text style={styles.contactPhone}>{contact.phones[0]?.number || ''}</Text>

          <View style={styles.qrWrap}>{renderQrSvg(230)}</View>

          <Text style={styles.hint}>
            Anyone can scan this QR with their camera to save this contact instantly.
          </Text>
        </View>

        <View style={styles.privacyCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.privacyTitle}>Hide Private Fields</Text>
            <Text style={styles.privacySub}>
              Share only name, company & primary number (omit email, address, notes)
            </Text>
          </View>
          <Switch
            value={hidePrivate}
            onValueChange={setHidePrivate}
            trackColor={{ false: '#CBD5E1', true: '#14B8A6' }}
          />
        </View>

        <View style={styles.actionsCol}>
          <TouchableOpacity style={styles.primaryBtn} onPress={() => setFullScreen(true)}>
            <Icon name="qr-code" size={20} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>Show Full Screen</Text>
          </TouchableOpacity>

          <View style={styles.rowBtns}>
            <TouchableOpacity style={styles.secBtn} onPress={handleShareQr}>
              <Icon name="share" size={18} color="#0F766E" />
              <Text style={styles.secBtnText}>Share Image</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secBtn} onPress={handleSaveToGallery}>
              <Icon name="download" size={18} color="#0F766E" />
              <Text style={styles.secBtnText}>Save to Gallery</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      <Modal visible={fullScreen} animationType="fade" onRequestClose={() => setFullScreen(false)}>
        <View style={styles.fullScreenWrap}>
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
  container: { flex: 1, backgroundColor: '#F8FAFC' },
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
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  body: { flex: 1, padding: 20, gap: 16 },
  qrCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 22,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  contactName: { fontSize: 20, fontWeight: '800', color: '#0F172A' },
  contactPhone: { fontSize: 14, fontWeight: '600', color: '#0F766E' },
  qrWrap: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#CCFBF1',
    marginVertical: 8,
  },
  hint: { fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 18 },
  privacyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  privacyTitle: { fontSize: 14.5, fontWeight: '700', color: '#0F172A' },
  privacySub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  actionsCol: { gap: 10 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0F766E',
    paddingVertical: 15,
    borderRadius: 16,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '700' },
  rowBtns: { flexDirection: 'row', gap: 10 },
  secBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#F0FDFA',
    borderWidth: 1.5,
    borderColor: '#0F766E',
    paddingVertical: 13,
    borderRadius: 14,
  },
  secBtnText: { color: '#0F766E', fontSize: 14, fontWeight: '700' },
  fullScreenWrap: {
    flex: 1,
    backgroundColor: '#0F766E',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 18,
  },
  closeFull: { position: 'absolute', top: 48, right: 20, padding: 8 },
  fullName: { color: '#FFFFFF', fontSize: 24, fontWeight: '800' },
  fullQrBox: { backgroundColor: '#FFFFFF', padding: 18, borderRadius: 24 },
  fullHint: { color: '#CCFBF1', fontSize: 14, fontWeight: '600' },
});
