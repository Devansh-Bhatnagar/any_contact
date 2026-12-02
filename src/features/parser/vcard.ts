import {
  ContactEmail,
  ContactLink,
  ContactPhone,
  LinkType,
  ParsedContactDraft,
  PhoneLabel,
  ScannedContact,
} from '../contacts/types';
import { normalizeToE164, phoneCompareKey } from './phoneUtils';

export interface VCardGenerateOptions {
  includePrivateFields?: boolean; // email, address, notes, secondary numbers
}

function unfoldVCardLines(raw: string): string[] {
  // RFC 6350/2426 line unfolding: CRLF/LF followed by single space or tab
  const unfolded = raw.replace(/\r?\n[ \t]/g, '');
  return unfolded.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function inferLinkType(url: string): LinkType {
  const lower = url.toLowerCase();
  if (lower.includes('instagram.com') || lower.includes('instagr.am')) return 'instagram';
  if (lower.includes('facebook.com') || lower.includes('fb.com')) return 'facebook';
  if (lower.includes('linkedin.com')) return 'linkedin';
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  return 'website';
}

function mapVCardTelLabel(paramStr: string): PhoneLabel {
  const p = paramStr.toUpperCase();
  if (p.includes('CELL') || p.includes('MOBILE')) return 'mobile';
  if (p.includes('WORK') || p.includes('FAX') || p.includes('PREF')) return 'work';
  if (p.includes('HOME')) return 'home';
  return 'other';
}

/**
 * Parses a single or multi-contact vCard (.vcf) string (v2.1, v3.0, v4.0).
 */
export function parseVCards(rawText: string): ParsedContactDraft[] {
  if (!rawText) return [];
  const matches = rawText.match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi);
  const blocks = matches && matches.length > 0 ? matches : /BEGIN:VCARD/i.test(rawText) ? [rawText] : [];
  const results: ParsedContactDraft[] = [];

  for (const block of blocks) {
    const lines = unfoldVCardLines(block);
    let fn = '';
    let nParts: string[] = [];
    let company = '';
    let designation = '';
    let addressText = '';
    let notes = '';
    const phones: ContactPhone[] = [];
    const seenPhoneKeys = new Set<string>();
    const emails: ContactEmail[] = [];
    const links: ContactLink[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const keyPart = line.slice(0, colonIdx);
      let valuePart = line.slice(colonIdx + 1).trim();

      if (/QUOTED-PRINTABLE/i.test(keyPart)) {
        valuePart = decodeQuotedPrintable(valuePart);
      }

      const [propRaw, ...params] = keyPart.split(';');
      const prop = propRaw.toUpperCase().replace(/^ITEM\d+\./, '');
      const paramStr = params.join(';');

      if (prop === 'FN' && valuePart) {
        fn = valuePart;
      } else if (prop === 'N' && valuePart) {
        // N:Last;First;Middle;Prefix;Suffix
        nParts = valuePart.split(';').map((s) => s.trim()).filter(Boolean);
      } else if (prop === 'ORG' && valuePart) {
        company = valuePart.split(';')[0].trim();
      } else if ((prop === 'TITLE' || prop === 'ROLE') && valuePart) {
        designation = valuePart;
      } else if (prop === 'TEL' && valuePart) {
        const normalized = normalizeToE164(valuePart) || valuePart.trim();
        const key = phoneCompareKey(normalized);
        if (key && !seenPhoneKeys.has(key)) {
          seenPhoneKeys.add(key);
          phones.push({
            number: normalized,
            label: mapVCardTelLabel(paramStr),
            primary: phones.length === 0 || /PREF/i.test(paramStr),
          });
        }
      } else if (prop === 'EMAIL' && valuePart && emails.length < 5) {
        emails.push({
          address: valuePart,
          label: /HOME/i.test(paramStr) ? 'home' : 'work',
        });
      } else if (prop === 'ADR' && valuePart) {
        const cleanAddr = valuePart
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .join(', ');
        if (cleanAddr) addressText = cleanAddr;
      } else if (prop === 'URL' && valuePart && links.length < 10) {
        links.push({ type: inferLinkType(valuePart), url: valuePart });
      } else if (prop === 'NOTE' && valuePart) {
        notes = valuePart.replace(/\\n/g, '\n');
      }
    }

    // Ensure at most 1 primary phone
    if (phones.length > 0 && !phones.some((p) => p.primary)) {
      phones[0].primary = true;
    } else if (phones.filter((p) => p.primary).length > 1) {
      let assigned = false;
      for (const p of phones) {
        if (p.primary && !assigned) assigned = true;
        else p.primary = false;
      }
    }

    const name =
      fn ||
      (nParts.length >= 2 ? `${nParts[1]} ${nParts[0]}`.trim() : nParts[0] || '');

    if (name || phones.length > 0 || emails.length > 0) {
      results.push({
        name,
        nameSource: 'import',
        type: company || designation ? 'business' : 'personal',
        phones: phones.slice(0, 5),
        emails,
        company,
        designation,
        address: addressText ? { text: addressText } : {},
        links,
        tags: [],
        notes,
        source: 'file',
        ocrEngine: 'none',
        rawText: block,
        confidence: 1,
      });
    }
  }

  return results;
}

/**
 * Parses MECARD QR payload (e.g. MECARD:N:Ramu;TEL:9848012345;ORG:Sri Sai;EMAIL:a@b.com;;)
 */
export function parseMecard(raw: string): ParsedContactDraft | null {
  if (!/^MECARD:/i.test(raw.trim())) return null;
  const body = raw.trim().slice(7);
  const fields = body.split(';').filter(Boolean);
  let name = '';
  let company = '';
  let address = '';
  let notes = '';
  const phones: ContactPhone[] = [];
  const emails: ContactEmail[] = [];
  const links: ContactLink[] = [];

  for (const field of fields) {
    const idx = field.indexOf(':');
    if (idx <= 0) continue;
    const key = field.slice(0, idx).toUpperCase();
    const val = field.slice(idx + 1).trim();
    if (!val) continue;
    if (key === 'N') name = val.replace(',', ' ').replace(/\s+/g, ' ').trim();
    else if (key === 'TEL') {
      const num = normalizeToE164(val) || val;
      phones.push({ number: num, label: 'mobile', primary: phones.length === 0 });
    } else if (key === 'EMAIL') {
      emails.push({ address: val, label: 'work' });
    } else if (key === 'ORG') company = val;
    else if (key === 'ADR') address = val;
    else if (key === 'URL') links.push({ type: inferLinkType(val), url: val });
    else if (key === 'NOTE') notes = val;
  }

  return {
    name,
    nameSource: 'import',
    type: company ? 'business' : 'personal',
    phones,
    emails,
    company,
    designation: '',
    address: address ? { text: address } : {},
    links,
    tags: [],
    notes,
    source: 'qr',
    ocrEngine: 'none',
    rawText: raw,
    confidence: 1,
  };
}

/**
 * Generates a vCard 3.0 string for a saved contact.
 * Supports privacy toggle to exclude private fields (emails, address, notes, secondary phones).
 */
export function generateVCard30(
  contact: ScannedContact,
  options: VCardGenerateOptions = { includePrivateFields: true }
): string {
  const includePrivate = options.includePrivateFields !== false;
  const displayName = (contact.name || contact.company || 'Contact').replace(/\r?\n/g, ' ');
  const parts = displayName.trim().split(/\s+/);
  const first = parts[0] || '';
  const last = parts.slice(1).join(' ');

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${displayName}`,
    `N:${last};${first};;;`,
  ];

  if (contact.company) {
    lines.push(`ORG:${contact.company.replace(/\r?\n/g, ' ')}`);
  }
  if (contact.designation) {
    lines.push(`TITLE:${contact.designation.replace(/\r?\n/g, ' ')}`);
  }

  const phonesToInclude = includePrivate
    ? contact.phones
    : contact.phones.filter((p) => p.primary).slice(0, 1);
  const finalPhones = phonesToInclude.length > 0 ? phonesToInclude : contact.phones.slice(0, 1);

  for (const p of finalPhones) {
    const typeTag =
      p.label === 'work'
        ? 'WORK,VOICE'
        : p.label === 'home'
        ? 'HOME,VOICE'
        : 'CELL,VOICE';
    lines.push(`TEL;TYPE=${typeTag}${p.primary ? ',PREF' : ''}:${p.number}`);
  }

  if (includePrivate) {
    for (const e of contact.emails || []) {
      lines.push(`EMAIL;TYPE=INTERNET,${e.label.toUpperCase()}:${e.address}`);
    }
    if (contact.address?.text) {
      lines.push(`ADR;TYPE=WORK:;;${contact.address.text.replace(/\r?\n/g, ', ')};;;;`);
    }
    for (const l of contact.links || []) {
      lines.push(`URL:${l.url}`);
    }
    if (contact.notes) {
      lines.push(`NOTE:${contact.notes.replace(/\r?\n/g, '\\n')}`);
    }
  }

  lines.push('END:VCARD');
  return lines.join('\r\n');
}
