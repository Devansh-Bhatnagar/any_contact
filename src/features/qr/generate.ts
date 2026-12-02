import QRCode from 'qrcode';
import { ScannedContact } from '../contacts/types';
import { generateVCard30 } from '../parser/vcard';

export interface QrSvgMatrix {
  size: number;
  pathData: string;
  vCardText: string;
}

/**
 * Generates an SVG path for a vCard 3.0 QR code completely offline on-device.
 */
export function buildContactQrSvg(
  contact: ScannedContact,
  includePrivateFields = true
): QrSvgMatrix {
  const vCardText = generateVCard30(contact, { includePrivateFields });
  const qr = QRCode.create(vCardText, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;

  // Build single SVG path with 1x1 rects per dark module for crisp rendering
  const parts: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (data[r * size + c]) {
        parts.push(`M${c},${r}h1v1h-1z`);
      }
    }
  }

  return {
    size,
    pathData: parts.join(''),
    vCardText,
  };
}
