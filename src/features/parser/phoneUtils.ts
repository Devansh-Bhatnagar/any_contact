import { ContactPhone, PhoneLabel } from '../contacts/types';

const TELUGU_DIGITS: Record<string, string> = {
  '౦': '0',
  '౧': '1',
  '౨': '2',
  '౩': '3',
  '౪': '4',
  '౫': '5',
  '౬': '6',
  '౭': '7',
  '౮': '8',
  '౯': '9',
};

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const SPOKEN_DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  // Telugu spoken digits
  sunna: '0',
  okati: '1',
  rendu: '2',
  moodu: '3',
  nalugu: '4',
  aidu: '5',
  aaru: '6',
  edu: '7',
  enimidi: '8',
  tommidi: '9',
  // Hindi spoken digits
  shunya: '0',
  ek: '1',
  do: '2',
  teen: '3',
  char: '4',
  paanch: '5',
  panch: '5',
  chhe: '6',
  saat: '7',
  aath: '8',
  nau: '9',
};

/**
 * Converts Telugu and Devanagari numerals to ASCII 0-9.
 */
export function convertIndicDigitsToAscii(input: string): string {
  if (!input) return '';
  return input.replace(/[౦-౯०-९]/g, (ch) => {
    return TELUGU_DIGITS[ch] ?? DEVANAGARI_DIGITS[ch] ?? ch;
  });
}

/**
 * Converts spoken digit sequences like "nine eight four eight double zero..."
 * into ASCII digits while preserving surrounding name text.
 */
export function spokenWordsToDigits(input: string): string {
  if (!input) return '';
  const normalized = convertIndicDigitsToAscii(input);
  const tokens = normalized.split(/(\s+|[,;]+)/);
  const out: string[] = [];
  let i = 0;

  while (i < tokens.length) {
    const raw = tokens[i];
    const clean = raw.toLowerCase().replace(/[^a-z0-9+]/g, '');

    if ((clean === 'double' || clean === 'triple') && i + 2 < tokens.length) {
      const nextWord = tokens[i + 2].toLowerCase().replace(/[^a-z0-9]/g, '');
      const digit = SPOKEN_DIGIT_WORDS[nextWord] ?? (/^\d$/.test(nextWord) ? nextWord : '');
      if (digit) {
        out.push(clean === 'double' ? digit.repeat(2) : digit.repeat(3));
        i += 3;
        continue;
      }
    }

    if (clean in SPOKEN_DIGIT_WORDS) {
      // Only treat single-letter 'o' as 0 if it is plain "o" (not "O:" office label) and adjacent to spoken digit words
      if (clean === 'o') {
        const isPlainO = /^[oO]$/.test(raw.trim());
        const prevClean = i >= 2 ? tokens[i - 2].toLowerCase().replace(/[^a-z0-9]/g, '') : '';
        const nextClean = i + 2 < tokens.length ? tokens[i + 2].toLowerCase().replace(/[^a-z0-9]/g, '') : '';
        const hasSpokenDigitNeighbor =
          prevClean in SPOKEN_DIGIT_WORDS ||
          nextClean in SPOKEN_DIGIT_WORDS;
        out.push(isPlainO && hasSpokenDigitNeighbor ? '0' : raw);
      } else {
        out.push(SPOKEN_DIGIT_WORDS[clean]);
      }
    } else {
      out.push(raw);
    }
    i++;
  }

  // Collapse spaces between adjacent digits: "9 8 4 8 0" -> "98480"
  return out
    .join('')
    .replace(/(\d)\s+(?=\d)/g, '$1');
}

/**
 * Repairs common OCR character confusions inside phone-like spans (O->0, l/I->1, S->5, B->8).
 */
export function repairOcrPhoneString(raw: string): string {
  let s = convertIndicDigitsToAscii(raw);
  // Only replace letters when they look embedded inside a numeric token
  s = s.replace(/[OoQq](?=\d)|(?<=\d)[OoQq]/g, '0');
  s = s.replace(/[lI|](?=\d)|(?<=\d)[lI|]/g, '1');
  s = s.replace(/S(?=\d{2})|(?<=\d{2})S/g, '5');
  s = s.replace(/B(?=\d{2})|(?<=\d{2})B/g, '8');
  return s;
}

/**
 * Normalizes a phone string to E.164 (defaulting Indian 10-digit & 0-prefixed numbers to +91).
 * Returns null if not a valid phone number.
 */
export function normalizeToE164(raw: string, defaultCountryCode = '+91'): string | null {
  if (!raw) return null;
  const repaired = repairOcrPhoneString(raw).trim();
  const hasLeadingPlus = repaired.startsWith('+');
  let digits = repaired.replace(/\D/g, '');

  if (!digits) return null;

  // Handle "0091..." international prefix
  if (!hasLeadingPlus && digits.startsWith('00') && digits.length >= 12) {
    digits = digits.slice(2);
    if (digits.length >= 10 && digits.length <= 15) {
      return `+${digits}`;
    }
  }

  // Handle "+91..." or "91..." (12 digits starting with 91 and valid Indian mobile/STD)
  if (hasLeadingPlus) {
    // Reject obvious noise
    if (digits.length < 7 || digits.length > 15) return null;
    // Common OCR double-plus or missing digits check for India: +91 + 10 digits
    if (digits.startsWith('91') && digits.length === 12) {
      return `+${digits}`;
    }
    return `+${digits}`;
  }

  // 12 digits starting with 91 and valid Indian mobile [6-9]
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return `+${digits}`;
  }

  // 11 digits starting with 0 + 10-digit Indian mobile or landline (e.g., 09848012345 or 04023456789)
  if (digits.length === 11 && digits.startsWith('0')) {
    const local10 = digits.slice(1);
    return `${defaultCountryCode}${local10}`;
  }

  // Standard 10-digit Indian mobile (starts 6-9) or 10-digit STD landline (e.g., 4023456789)
  if (digits.length === 10) {
    return `${defaultCountryCode}${digits}`;
  }

  // Toll-free numbers like 1800-xxx-xxxx (10 or 11 digits)
  if ((digits.length === 10 || digits.length === 11) && digits.startsWith('1800')) {
    return digits;
  }

  // Short Indian STD landline (e.g. 8-9 digits with leading 0? Already handled; without leading 0, 7-9 digits if valid)
  if (digits.length >= 7 && digits.length <= 15) {
    return hasLeadingPlus ? `+${digits}` : `${defaultCountryCode}${digits}`;
  }

  return null;
}

/**
 * Validates whether a phone number is valid for saving.
 * Supports E.164 (+919848012345), Indian 10-digit mobiles/landlines, and toll-free 1800 numbers.
 */
export function isValidPhoneNumber(raw: string): boolean {
  if (!raw) return false;
  const digits = repairOcrPhoneString(raw).replace(/\D/g, '');
  if (!digits) return false;
  if (digits.startsWith('1800') && (digits.length === 10 || digits.length === 11)) return true;

  // If +91 or Indian local number
  if (digits.startsWith('91') && digits.length === 12) {
    const subscriber = digits.slice(2);
    // Mobile starts 6-9, landline starts 1-8 (STD codes 11..8xx)
    return /^[1-9]\d{9}$/.test(subscriber);
  }
  if (digits.length === 10) {
    return /^[1-9]\d{9}$/.test(digits);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return /^[1-9]\d{9}$/.test(digits.slice(1));
  }
  // International E.164
  return raw.trim().startsWith('+') && digits.length >= 7 && digits.length <= 15;
}

/**
 * Canonical comparison key for duplicate detection (last 10 digits if >=10, else all digits).
 */
export function phoneCompareKey(raw: string): string {
  const digits = convertIndicDigitsToAscii(raw).replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function formatPhoneForDisplay(raw: string): string {
  const e164 = normalizeToE164(raw);
  if (!e164) return raw;
  if (e164.startsWith('+91') && e164.length === 13) {
    const local = e164.slice(3);
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }
  return e164;
}

function inferLabelFromPrefix(prefix: string, normalized: string): PhoneLabel {
  const p = prefix.toLowerCase();
  if (/\b(home|res|residence|personal)\b/.test(p)) return 'home';
  if (/\b(office|off|work|desk|landline|tel|fax|board|reception)\b/.test(p)) return 'work';
  if (/\b(mob|mobile|cell|phone|ph|wa|whatsapp|call|contact)\b/.test(p)) return 'mobile';
  // Heuristic: Indian numbers starting with +91 followed by 6-9 are mobile; 1-5 are landlines (work)
  if (normalized.startsWith('+91') && normalized.length === 13) {
    return /^[6-9]/.test(normalized.slice(3)) ? 'mobile' : 'work';
  }
  return 'mobile';
}

/**
 * Extracts all valid phone numbers from raw text (visiting cards, shop boards, voice transcripts, SMS).
 * Handles:
 * - +91 98480 12345, +91-98480-12345, 09848012345, 98480 12345
 * - Landlines: 040-23456789, (080) 2345 6789, 044 2815 1234
 * - Multiple slash/comma separated numbers: "98480 12345 / 99890 54321" or "+91 9848012345 / 46"
 * - Telugu / Devanagari digits & OCR character glitches
 */
export function extractPhonesFromText(rawText: string): ContactPhone[] {
  if (!rawText) return [];
  const lines = spokenWordsToDigits(rawText).split(/\r?\n/);
  const found: ContactPhone[] = [];
  const seenKeys = new Set<string>();

  const pushNumber = (candidate: string, contextPrefix: string) => {
    // Reject Indian 6-digit pincodes or dates or GSTIN fragments
    const digitsOnly = repairOcrPhoneString(candidate).replace(/\D/g, '');
    if (digitsOnly.length < 7) return;
    if (/^(19|20)\d{6}$/.test(digitsOnly)) return; // YYYYMMDD date

    const e164 = normalizeToE164(candidate);
    if (!e164 || !isValidPhoneNumber(e164)) return;

    const key = phoneCompareKey(e164);
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);

    const label = inferLabelFromPrefix(contextPrefix, e164);
    found.push({
      number: e164,
      label,
      primary: false,
    });
  };

  for (const rawLine of lines) {
    const line = repairOcrPhoneString(rawLine);
    // Ignore GSTIN / CIN / PAN lines unless they also contain a phone prefix
    if (/\b(GSTIN|GST\s*NO|PAN|CIN|TAN|REG\.?\s*NO)\b/i.test(line) && !/\b(mob|ph|tel|cell|call|wa)\b/i.test(line)) {
      continue;
    }

    // Handle shorthand suffix numbers like "9848012345 / 46" or "98480 12345 / 46"
    const shorthandMatch = line.match(
      /(\+?91[\s.-]?)?([6-9]\d{4}[\s.-]?\d{5})\s*[/,&]\s*(\d{2,4})(?!\d)/
    );
    if (shorthandMatch) {
      const compactTen = shorthandMatch[2].replace(/\D/g, '');
      const fullBase = (shorthandMatch[1] || '') + compactTen;
      const suffix = shorthandMatch[3];
      const second = fullBase.slice(0, fullBase.length - suffix.length) + suffix;
      pushNumber(fullBase, line);
      pushNumber(second, line);
    }

    // Match phone-like patterns
    const phoneRegex =
      /(?:\+?\d{1,3}[\s.-]?)?(?:\(\s*0?\d{2,5}\s*\)|0?\d{2,5})?[\s.-]?\d{3,5}[\s.-]?\d{3,5}(?:[\s.-]?\d{2,4})?/g;

    let match: RegExpExecArray | null;
    while ((match = phoneRegex.exec(line)) !== null) {
      const rawMatch = match[0].trim();
      const digits = rawMatch.replace(/\D/g, '');
      // Must be 10..15 digits (or 7..9 if explicitly prefixed by Tel/Ph/Office/Fax)
      const prefixSlice = line.slice(Math.max(0, match.index - 18), match.index);
      const hasPhoneKeyword = /\b(ph|tel|mob|mobile|cell|off|office|res|fax|wa|whatsapp|call|contact|no|number)\s*[:.-]?$/i.test(
        prefixSlice
      );

      if (digits.length >= 10 && digits.length <= 15) {
        // Avoid matching 12-digit Aadhaar or 10-digit pure invoice IDs unless formatted or starts with valid Indian code
        if (digits.length === 10 && !/^[1-9]/.test(digits)) continue;
        pushNumber(rawMatch, prefixSlice);
      } else if (digits.length >= 7 && digits.length <= 9 && hasPhoneKeyword) {
        pushNumber(rawMatch, prefixSlice);
      }
    }
  }

  // Assign primary to first mobile number, or first number overall
  if (found.length > 0) {
    const mobileIdx = found.findIndex((p) => p.label === 'mobile');
    const primaryIdx = mobileIdx >= 0 ? mobileIdx : 0;
    found[primaryIdx].primary = true;
  }

  return found.slice(0, 5);
}
