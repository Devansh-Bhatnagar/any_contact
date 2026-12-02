import {
  ContactEmail,
  ContactLink,
  ContactSource,
  LinkType,
  OcrBlock,
  OcrEngine,
  OcrRawResult,
  ParsedContactDraft,
} from '../contacts/types';
import {
  convertIndicDigitsToAscii,
  extractPhonesFromText,
  normalizeToE164,
  spokenWordsToDigits,
} from './phoneUtils';
import { parseMecard, parseVCards } from './vcard';

const DESIGNATION_KEYWORDS = [
  'managing director',
  'executive director',
  'associate director',
  'assistant manager',
  'general manager',
  'regional manager',
  'branch manager',
  'sales manager',
  'marketing manager',
  'operations manager',
  'project manager',
  'business development',
  'chief executive',
  'chartered accountant',
  'company secretary',
  'vice president',
  'co-founder',
  'cofounder',
  'proprietor',
  'founder',
  'director',
  'partner',
  'owner',
  'chairman',
  'president',
  'ceo',
  'cto',
  'cfo',
  'coo',
  'md',
  'gm',
  'vp',
  'avp',
  'manager',
  'head',
  'lead',
  'supervisor',
  'superintendent',
  'engineer',
  'architect',
  'developer',
  'consultant',
  'advisor',
  'advocate',
  'lawyer',
  'attorney',
  'doctor',
  'physician',
  'surgeon',
  'dentist',
  'pharmacist',
  'officer',
  'executive',
  'representative',
  'coordinator',
  'specialist',
  'analyst',
  'designer',
  'photographer',
  'dealer',
  'distributor',
  'wholesaler',
  'retailer',
  'contractor',
  'broker',
  'realtor',
  'agent',
  'technician',
  'auditor',
  'accountant',
  'principal',
  'professor',
  'trainer',
  'instructor',
  'chef',
];

const COMPANY_SUFFIX_KEYWORDS = [
  'private limited',
  'pvt. ltd',
  'pvt ltd',
  'p. ltd',
  'limited',
  'llp',
  'ltd',
  'inc',
  'llc',
  'corp',
  'corporation',
  'enterprises',
  'enterprise',
  'industries',
  'industrial',
  'solutions',
  'technologies',
  'technology',
  'infotech',
  'systems',
  'services',
  'associates',
  'consultants',
  'consultancy',
  'traders',
  'trading',
  'exports',
  'imports',
  'motors',
  'automobiles',
  'auto',
  'jewellers',
  'jewellers',
  'jewels',
  'textiles',
  'silks',
  'garments',
  'emporium',
  'boutique',
  'tailors',
  'hospital',
  'hospitals',
  'clinic',
  'diagnostics',
  'pharmacy',
  'medicals',
  'dental',
  'opticals',
  'optical',
  'restaurant',
  'restaurants',
  'hotel',
  'hotels',
  'sweets',
  'bakery',
  'cafe',
  'catering',
  'builders',
  'constructions',
  'construction',
  'developers',
  'infra',
  'infrastructure',
  'properties',
  'realty',
  'estates',
  'agency',
  'agencies',
  'studio',
  'salon',
  'spa',
  'academy',
  'institute',
  'school',
  'college',
  'logistics',
  'travels',
  'tours',
  'cargo',
  'hardware',
  'electricals',
  'electronics',
  'furnitures',
  'furniture',
  'stores',
  'store',
  'mart',
  'supermarket',
  'bazaar',
  'works',
  'engineering',
  'packers',
  'movers',
  'prints',
  'printers',
  'communications',
  'media',
  'digital',
  'group',
  'co.',
  '& co',
  'sons',
  'brothers',
  'bros',
  'shop',
];

const HONORIFIC_REGEX =
  /^(?:mr\.?|mrs\.?|ms\.?|miss|dr\.?|er\.?|prof\.?|adv\.?|ca\.?|sri|shri|smt\.?|kumari)\s+/i;

const ADDRESS_KEYWORDS = [
  'road',
  'rd',
  'street',
  'st',
  'lane',
  'cross',
  'main',
  'nagar',
  'colony',
  'layout',
  'enclave',
  'extension',
  'extn',
  'phase',
  'sector',
  'block',
  'plot',
  'flat',
  'floor',
  'flr',
  'door no',
  'd.no',
  'h.no',
  'shop no',
  'opp.',
  'opp ',
  'opposite',
  'near',
  'behind',
  'beside',
  'above',
  'below',
  'complex',
  'plaza',
  'tower',
  'towers',
  'arcade',
  'chamber',
  'chambers',
  'bhavan',
  'market',
  'bazar',
  'bazaar',
  'circle',
  'junction',
  'chowk',
  'marg',
  'highway',
  'dist',
  'district',
  'mandal',
  'taluk',
  'pin',
  'pincode',
  'hyderabad',
  'secunderabad',
  'bengaluru',
  'bangalore',
  'chennai',
  'mumbai',
  'pune',
  'delhi',
  'new delhi',
  'noida',
  'gurgaon',
  'gurugram',
  'kolkata',
  'ahmedabad',
  'surat',
  'jaipur',
  'lucknow',
  'vijayawada',
  'visakhapatnam',
  'vizag',
  'warangal',
  'tirupati',
  'guntur',
  'rajahmundry',
  'kakinada',
  'nellore',
  'karimnagar',
  'nizamabad',
  'khammam',
  'telangana',
  'andhra pradesh',
  'karnataka',
  'tamil nadu',
  'maharashtra',
  'kerala',
  'gujarat',
  'rajasthan',
  'uttar pradesh',
  'india',
];

const NOISE_PHRASES = [
  'gstin',
  'gst no',
  'pan no',
  'cin:',
  'iso 9001',
  'certified',
  'since 19',
  'since 20',
  'all kinds of',
  'we deal in',
  'specialists in',
  'authorized dealer',
  'authorised dealer',
  'wholesale & retail',
  'visit us',
  'thank you',
  'follow us',
  'scan me',
  'save contact',
  'timing',
  'open daily',
  'sunday closed',
];

interface AnnotatedLine {
  text: string;
  height: number;
  top: number;
  left: number;
  index: number;
}

function cleanEmailCandidate(raw: string): string {
  return raw
    .replace(/\s+/g, '')
    .replace(/\[at\]|\(at\)/gi, '@')
    .replace(/\[dot\]|\(dot\)/gi, '.')
    .replace(/,([a-z]{2,4})$/i, '.$1')
    .replace(/\.{2,}/g, '.')
    .toLowerCase();
}

export function extractEmailsFromText(rawText: string): ContactEmail[] {
  if (!rawText) return [];
  const normalized = rawText
    .replace(/\[at\]|\(at\)/gi, '@')
    .replace(/\[dot\]|\(dot\)/gi, '.')
    // Fix OCR spacing around @: "info @ company.com"
    .replace(/\s*@\s*/g, '@')
    // Fix OCR comma before TLD: "gmail,com" -> "gmail.com"
    .replace(/([a-zA-Z0-9_-]+),(com|in|co\.in|org|net|edu|io|co)\b/gi, '$1.$2');

  const regex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const matches = normalized.match(regex) || [];
  const seen = new Set<string>();
  const emails: ContactEmail[] = [];

  for (const m of matches) {
    const clean = cleanEmailCandidate(m);
    if (!seen.has(clean) && emails.length < 5) {
      seen.add(clean);
      const isPersonalDomain = /(gmail|yahoo|outlook|hotmail|icloud|rediffmail)\./i.test(clean);
      emails.push({
        address: clean,
        label: isPersonalDomain ? 'personal' : 'work',
      });
    }
  }
  return emails;
}

function classifySocialLink(url: string): LinkType {
  const lower = url.toLowerCase();
  if (lower.includes('instagram.com') || lower.includes('instagr.am')) return 'instagram';
  if (lower.includes('facebook.com') || lower.includes('fb.com')) return 'facebook';
  if (lower.includes('linkedin.com')) return 'linkedin';
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  return 'website';
}

export function extractLinksFromText(
  rawText: string,
  extractedEmails: ContactEmail[] = []
): ContactLink[] {
  if (!rawText) return [];
  const emailDomains = new Set(
    extractedEmails.map((e) => e.address.split('@')[1]?.toLowerCase()).filter(Boolean)
  );
  const emailFullSet = new Set(extractedEmails.map((e) => e.address.toLowerCase()));

  // Strip emails before matching URLs so "ravi@acme.com" isn't also matched as "acme.com"
  let scrubbed = rawText;
  for (const e of extractedEmails) {
    scrubbed = scrubbed.split(e.address).join(' ');
  }
  scrubbed = scrubbed.replace(/[a-zA-Z0-9._%+-]+\s*@\s*[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ');

  const urlRegex =
    /(?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+|(?:instagram\.com|facebook\.com|fb\.com|linkedin\.com|youtube\.com|youtu\.be)\/[^\s<>"{}|\\^`[\]]+|\b[a-zA-Z0-9-]{2,}\.(?:com|in|co\.in|org|net|io|app|biz|info)\b(?:\/[^\s<>"{}|\\^`[\]]*)?/gi;

  const matches = scrubbed.match(urlRegex) || [];
  const seen = new Set<string>();
  const links: ContactLink[] = [];

  for (let rawUrl of matches) {
    rawUrl = rawUrl.replace(/[.,;:!?)]+$/, '').trim();
    if (!rawUrl || emailFullSet.has(rawUrl.toLowerCase())) continue;
    // Skip if it's purely the email's generic provider
    if (emailDomains.has(rawUrl.toLowerCase()) && /^(gmail|yahoo|outlook|hotmail)\./i.test(rawUrl)) {
      continue;
    }
    const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const key = withScheme.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
    if (seen.has(key)) continue;
    seen.add(key);

    links.push({
      type: classifySocialLink(withScheme),
      url: withScheme,
    });
    if (links.length >= 10) break;
  }

  return links;
}

function buildAnnotatedLines(rawText: string, blocks?: OcrBlock[]): AnnotatedLine[] {
  if (blocks && blocks.length > 0) {
    const items: AnnotatedLine[] = [];
    let idx = 0;
    for (const block of blocks) {
      if (block.lines && block.lines.length > 0) {
        for (const line of block.lines) {
          const t = line.text.trim();
          if (!t) continue;
          items.push({
            text: t,
            height: line.frame?.height || block.frame?.height || 20,
            top: line.frame?.top ?? block.frame?.top ?? idx * 30,
            left: line.frame?.left ?? block.frame?.left ?? 0,
            index: idx++,
          });
        }
      } else if (block.text.trim()) {
        for (const sub of block.text.split(/\r?\n/)) {
          const t = sub.trim();
          if (!t) continue;
          items.push({
            text: t,
            height: block.frame?.height || 20,
            top: block.frame?.top ?? idx * 30,
            left: block.frame?.left ?? 0,
            index: idx++,
          });
        }
      }
    }
    if (items.length > 0) {
      // Sort top-to-bottom (grouping lines on nearly the same baseline left-to-right)
      return items.sort((a, b) => {
        if (Math.abs(a.top - b.top) <= Math.min(a.height, b.height) * 0.45) {
          return a.left - b.left;
        }
        return a.top - b.top;
      });
    }
  }

  return rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((text, idx) => ({
      text,
      height: idx === 0 ? 28 : 20,
      top: idx * 30,
      left: 0,
      index: idx,
    }));
}

function isLikelyAddressLine(line: string): boolean {
  const lower = line.toLowerCase();
  if (/\b[1-8]\d{5}\b/.test(line)) return true; // Indian pincode
  if (/\b(?:h\.?\s*no|d\.?\s*no|plot\s*no|shop\s*no|flat\s*no|sy\.?\s*no|#\s*\d+)\b/i.test(line)) {
    return true;
  }
  let hits = 0;
  for (const kw of ADDRESS_KEYWORDS) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[\\s,.])${escaped}(?:$|[\\s,.])`, 'i').test(lower)) {
      hits++;
    }
  }
  return hits >= 1 && (line.includes(',') || line.length > 18 || /\d/.test(line));
}

function isLikelyDesignation(line: string): boolean {
  const lower = line.toLowerCase().trim();
  if (lower.length > 65 || /@|www\.|https?:\/\//i.test(lower)) return false;
  return DESIGNATION_KEYWORDS.some((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
  });
}

function isLikelyCompany(line: string, domainHints: string[]): boolean {
  const lower = line.toLowerCase().trim();
  if (/@|https?:\/\//i.test(lower)) return false;
  if (NOISE_PHRASES.some((n) => lower.includes(n))) return false;
  if (COMPANY_SUFFIX_KEYWORDS.some((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[\\s&.,])${escaped}(?:$|[\\s.,])`, 'i').test(lower);
  })) {
    return true;
  }
  const compact = lower.replace(/[^a-z0-9]/g, '');
  if (compact.length >= 4 && domainHints.some((d) => d.includes(compact) || compact.includes(d))) {
    return true;
  }
  return false;
}

function isNoiseOrContactMetadata(line: string): boolean {
  const lower = line.toLowerCase().trim();
  if (lower.length < 2) return true;
  if (/@|https?:\/\/|www\./i.test(lower)) return true;
  if (NOISE_PHRASES.some((n) => lower.includes(n))) return true;
  // Mostly digits / phone line
  const digits = convertIndicDigitsToAscii(line).replace(/\D/g, '').length;
  const letters = (line.match(/\p{L}/gu) || []).length;
  if (digits >= 6 && digits >= letters) return true;
  if (letters < 2) return true;
  return false;
}

function parseVoiceOrMessagePattern(rawText: string): { name?: string; company?: string } {
  const cleaned = rawText.trim();
  // e.g. "Ramu, number 9848012345" or "Save Ramu 9848012345" or "Ramu phone 98480..."
  const voiceMatch = cleaned.match(
    /^(?:save|add|create|contact|call)?\s*([\p{L}][\p{L}\s.]{1,40}?)(?:\s*[,:-]|\s+(?:number|no|phone|mobile|cell|ka|ki|gari)\b)/iu
  );
  if (voiceMatch && voiceMatch[1]) {
    const candidate = voiceMatch[1].trim();
    if (candidate.length >= 2 && !/^(my|new|this|that|a|the)$/i.test(candidate)) {
      return { name: candidate };
    }
  }

  // Fallback for "Ramu 9848012345" (name words directly before digits)
  const spokenFixed = spokenWordsToDigits(cleaned);
  const beforeDigits = spokenFixed.match(/^([\p{L}][\p{L}\s.]{1,35}?)\s+(?:\+?\d[\d\s-]{6,})/u);
  if (beforeDigits && beforeDigits[1]) {
    const candidate = beforeDigits[1].trim();
    if (!/^(number|phone|mobile|call|save|contact)$/i.test(candidate)) {
      return { name: candidate };
    }
  }

  return {};
}

function parseDeepLinkOrSocialUrl(
  rawText: string
): Partial<ParsedContactDraft> | null {
  const trimmed = rawText.trim();

  // tel:+919848012345
  if (/^tel:/i.test(trimmed)) {
    const rawNum = decodeURIComponent(trimmed.slice(4).split('?')[0]);
    const norm = normalizeToE164(rawNum) || rawNum;
    return {
      phones: norm ? [{ number: norm, label: 'mobile', primary: true }] : [],
      source: 'link',
    };
  }

  // mailto:foo@bar.com?subject=...
  if (/^mailto:/i.test(trimmed)) {
    const addr = decodeURIComponent(trimmed.slice(7).split('?')[0]);
    const localName = addr.split('@')[0]?.replace(/[._-]+/g, ' ') || '';
    const titleName = localName
      .split(' ')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return {
      name: titleName,
      emails: addr ? [{ address: addr.toLowerCase(), label: 'work' }] : [],
      source: 'link',
    };
  }

  // sms:+919848012345?body=...
  if (/^smsto?:/i.test(trimmed)) {
    const afterScheme = trimmed.replace(/^smsto?:/i, '');
    const [numPart, queryPart] = afterScheme.split('?');
    const norm = normalizeToE164(decodeURIComponent(numPart)) || numPart;
    let body = '';
    if (queryPart) {
      const m = queryPart.match(/(?:^|&)body=([^&]+)/i);
      if (m) body = decodeURIComponent(m[1].replace(/\+/g, ' '));
    }
    const phones = norm ? [{ number: norm, label: 'mobile' as const, primary: true }] : [];
    const extraPhones = body ? extractPhonesFromText(body) : [];
    return {
      phones: phones.length > 0 ? phones : extraPhones,
      notes: body,
      source: 'link',
    };
  }

  // geo:17.3850,78.4867?q=Sri+Sai+Traders or Google Maps URL
  if (/^geo:/i.test(trimmed) || /maps\.google\.|goo\.gl\/maps|maps\.app\.goo\.gl/i.test(trimmed)) {
    let lat: number | undefined;
    let lng: number | undefined;
    let label = '';
    const geoMatch = trimmed.match(/^geo:\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:\?q=([^&]+))?/i);
    if (geoMatch) {
      lat = parseFloat(geoMatch[1]);
      lng = parseFloat(geoMatch[2]);
      label = geoMatch[3] ? decodeURIComponent(geoMatch[3].replace(/\+/g, ' ')) : '';
    }
    return {
      name: label,
      address: { text: label || trimmed, lat, lng },
      links: /^https?:/i.test(trimmed) ? [{ type: 'other', url: trimmed }] : [],
      source: 'location',
    };
  }

  // Single social profile URL: Instagram, LinkedIn, Facebook, YouTube
  if (/^https?:\/\/(?:www\.)?(instagram\.com|facebook\.com|fb\.com|linkedin\.com|youtube\.com|youtu\.be)\//i.test(trimmed) && !/\s/.test(trimmed)) {
    const linkType = classifySocialLink(trimmed);
    let slug = '';
    try {
      const u = new URL(trimmed);
      const segments = u.pathname.split('/').filter(Boolean);
      const candidateSeg =
        segments[0] === 'in' || segments[0] === 'company' ? segments[1] : segments[0];
      if (candidateSeg && !['share', 'p', 'reel', 'watch', 'channel'].includes(candidateSeg.toLowerCase())) {
        slug = candidateSeg
          .replace(/^@/, '')
          .replace(/[._-]+/g, ' ')
          .replace(/\d+$/, '')
          .trim();
        slug = slug
          .split(' ')
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
      }
    } catch {
      // Ignore URL parse error
    }
    return {
      name: slug,
      links: [{ type: linkType, url: trimmed }],
      source: 'social',
    };
  }

  return null;
}

function cleanLabelPrefix(line: string): string {
  return line
    .replace(/^(?:name|contact|person|attn|kind\s*attn|company|firm|org|organization|designation|role|title|address|add|office|branch)\s*[:.-]\s*/i, '')
    .trim();
}

/**
 * Unified, layout-aware contact parser for:
 * - Camera / Gallery OCR (visiting cards & shop boards, English / Hindi / Telugu)
 * - Voice transcripts ("Ramu, number 98...")
 * - Share sheet text, SMS/WhatsApp snippets
 * - QR codes (vCard, MECARD, tel:, URL)
 * - Deep links & Social profile URLs
 */
export function parseContactInput(
  input: string | OcrRawResult,
  sourceHint: ContactSource = 'manual'
): ParsedContactDraft {
  const isOcrObj = typeof input !== 'string';
  const rawText = isOcrObj ? input.rawText || '' : input || '';
  const blocks = isOcrObj ? input.blocks : undefined;
  const ocrEngine: OcrEngine = isOcrObj ? input.engine : 'none';

  // 0. If OCR detected a QR code on the card, parse it and merge with OCR text!
  if (isOcrObj && input.qrCodes && input.qrCodes.length > 0) {
    const qrPayload = input.qrCodes[0];
    if (/BEGIN:VCARD/i.test(qrPayload)) {
      const parsed = parseVCards(qrPayload)[0];
      if (parsed && (parsed.name || parsed.phones.length > 0)) {
        return { ...parsed, source: sourceHint, ocrEngine };
      }
    }
    if (/^MECARD:/i.test(qrPayload)) {
      const parsed = parseMecard(qrPayload);
      if (parsed) return { ...parsed, source: sourceHint, ocrEngine };
    }
  }

  // 1. Check structured payloads (vCard, MECARD, deep links, social URLs)
  if (/BEGIN:VCARD/i.test(rawText)) {
    const vcard = parseVCards(rawText)[0];
    if (vcard) {
      return { ...vcard, source: sourceHint, ocrEngine };
    }
  }
  if (/^MECARD:/i.test(rawText.trim())) {
    const mecard = parseMecard(rawText);
    if (mecard) return { ...mecard, source: sourceHint, ocrEngine };
  }

  const linkPartial = parseDeepLinkOrSocialUrl(rawText);
  if (linkPartial) {
    return {
      name: linkPartial.name || '',
      nameSource: linkPartial.name ? 'import' : 'typed',
      type: 'business',
      phones: linkPartial.phones || [],
      emails: linkPartial.emails || [],
      company: linkPartial.company || '',
      designation: linkPartial.designation || '',
      address: linkPartial.address || {},
      links: linkPartial.links || [],
      tags: [],
      notes: linkPartial.notes || '',
      source: linkPartial.source || sourceHint,
      ocrEngine,
      rawText,
      confidence: 0.95,
    };
  }

  // 2. Extract structured entities from text
  const phones = extractPhonesFromText(rawText);
  const emails = extractEmailsFromText(rawText);
  const links = extractLinksFromText(rawText, emails);

  // Domain keywords to help identify Company Name (e.g. "srisaiinfra" from www.srisaiinfra.com)
  const domainHints: string[] = [];
  for (const e of emails) {
    const dom = e.address.split('@')[1]?.split('.')[0];
    if (dom && !['gmail', 'yahoo', 'outlook', 'hotmail', 'icloud', 'rediffmail'].includes(dom)) {
      domainHints.push(dom.toLowerCase());
    }
  }
  for (const l of links) {
    if (l.type === 'website') {
      const dom = l.url.replace(/^https?:\/\/(www\.)?/, '').split('.')[0];
      if (dom && dom.length >= 4) domainHints.push(dom.toLowerCase());
    }
  }

  // 3. Voice / quick text hint ("Ramu, number 98...")
  if (sourceHint === 'voice' || rawText.split(/\r?\n/).length <= 2) {
    const voiceHint = parseVoiceOrMessagePattern(rawText);
    if (voiceHint.name && phones.length > 0 && rawText.split(/\r?\n/).length <= 2) {
      return {
        name: voiceHint.name,
        nameSource: sourceHint === 'voice' ? 'voice' : 'ocr',
        type: 'personal',
        phones,
        emails,
        company: voiceHint.company || '',
        designation: '',
        address: {},
        links,
        tags: [],
        notes: '',
        source: sourceHint,
        ocrEngine,
        rawText,
        confidence: 0.9,
      };
    }
  }

  // 4. Layout-aware line classification for Visiting Cards & Shop Boards
  const lines = buildAnnotatedLines(rawText, blocks);
  let name = '';
  let company = '';
  let designation = '';
  const addressLines: string[] = [];
  const remainingCandidates: AnnotatedLine[] = [];

  // Pre-pass: explicit prefixes ("Name:", "Company:", "Designation:", "Address:") and inline "Name - Role"
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const t = l.text;

    if (/^(?:name|contact|person|attn)\s*[:.-]\s+/i.test(t) && !name) {
      name = cleanLabelPrefix(t);
      continue;
    }
    if (/^(?:company|firm|org|organization|business)\s*[:.-]\s+/i.test(t) && !company) {
      company = cleanLabelPrefix(t);
      continue;
    }
    if (/^(?:designation|role|title|position)\s*[:.-]\s+/i.test(t) && !designation) {
      designation = cleanLabelPrefix(t);
      continue;
    }
    if (/^(?:address|add|office|regd\.?\s*office|branch)\s*[:.-]\s*/i.test(t)) {
      const cleaned = cleanLabelPrefix(t);
      if (cleaned) addressLines.push(cleaned);
      continue;
    }

    // Handle "Aarav Sharma | Managing Director" or "Aarav Sharma - Sales Manager"
    const inlineSplit = t.split(/\s*[|–—-]\s*/);
    if (inlineSplit.length === 2 && isLikelyDesignation(inlineSplit[1]) && !isLikelyAddressLine(t)) {
      if (!name && !isNoiseOrContactMetadata(inlineSplit[0])) {
        name = inlineSplit[0].trim();
      }
      if (!designation) {
        designation = inlineSplit[1].trim();
      }
      continue;
    }

    if (isLikelyAddressLine(t)) {
      // Strip trailing phone/email if accidentally on same line
      const cleanedAddr = t
        .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
        .replace(/(?:ph|mob|tel|cell)[:.\s-]*\+?\d[\d\s-]{7,}/gi, '')
        .trim();
      if (cleanedAddr.length >= 4) addressLines.push(cleanedAddr);
      continue;
    }

    if (isNoiseOrContactMetadata(t)) {
      continue;
    }

    if (!designation && isLikelyDesignation(t) && !isLikelyCompany(t, domainHints)) {
      designation = t;
      // Strong signal: the line immediately above designation on a visiting card is almost always the Person Name!
      if (!name && i > 0) {
        const prev = lines[i - 1];
        if (
          !isNoiseOrContactMetadata(prev.text) &&
          !isLikelyAddressLine(prev.text) &&
          !isLikelyCompany(prev.text, domainHints) &&
          prev.text.split(/\s+/).length <= 5
        ) {
          name = cleanLabelPrefix(prev.text).replace(HONORIFIC_REGEX, (m) => m.trim() + ' ').trim();
        }
      }
      continue;
    }

    if (!company && isLikelyCompany(t, domainHints)) {
      company = cleanLabelPrefix(t);
      continue;
    }

    remainingCandidates.push(l);
  }

  // If address was split across a line right before a pincode line, append pincode-bearing lines already captured;
  // also check for orphan pincode/city continuation lines
  for (const cand of remainingCandidates) {
    if (cand.text === name || cand.text === company || cand.text === designation) continue;

    // If cand is right below an address line and contains a city/state or pincode
    if (addressLines.length > 0 && /\b[1-8]\d{5}\b/.test(cand.text)) {
      addressLines.push(cand.text);
    }
  }

  // Pick Company & Name from remaining candidates using font height + position + name heuristics
  const unused = remainingCandidates.filter(
    (c) =>
      c.text !== name &&
      c.text !== company &&
      c.text !== designation &&
      !addressLines.includes(c.text)
  );

  // Sort unused by bounding-box font height descending, then top ascending
  const byProminence = [...unused].sort((a, b) => {
    if (Math.abs(b.height - a.height) > 4) return b.height - a.height;
    return a.top - b.top;
  });

  if (!name) {
    // First look for explicit honorific or 2-3 word human name shape
    const honorificCand = unused.find((c) => HONORIFIC_REGEX.test(c.text));
    if (honorificCand) {
      name = honorificCand.text;
    } else {
      const personCand = byProminence.find((c) => {
        const words = c.text.split(/\s+/);
        const hasDigits = /\d/.test(c.text);
        const allCapsLong = c.text === c.text.toUpperCase() && words.length >= 2 && c.text.length > 14;
        // On a visiting card, ALL CAPS giant header is usually Company unless no company exists yet
        if (allCapsLong && !company) return false;
        return !hasDigits && words.length >= 1 && words.length <= 4 && c.text.length <= 42;
      });
      if (personCand) {
        name = personCand.text;
      }
    }
  }

  if (!company) {
    const companyCand = byProminence.find(
      (c) =>
        c.text !== name &&
        c.text.length >= 3 &&
        c.text.length <= 80 &&
        !/^(call|mobile|phone|email|web|website)$/i.test(c.text)
    );
    if (companyCand) {
      company = companyCand.text;
    }
  }

  // Fallback: if we found a company-looking header in `name` and no `company` (e.g. a shop board like "SRI SAI KIRANA & GENERAL STORES"),
  // promote it to `company` and also keep it as `name` if no personal name exists so the user isn't blocked!
  if (!company && name && isLikelyCompany(name, domainHints)) {
    company = name;
  }

  // Extract hashtags / GSTIN / quick tags
  const tags: string[] = [];
  if (company || designation) tags.push('business');

  const addressText = addressLines.join(', ').replace(/,\s*,/g, ',').trim();
  const isBusiness = Boolean(company || designation || emails.some((e) => e.label === 'work') || links.length > 0);

  return {
    name: name.trim(),
    nameSource: name.trim() ? (sourceHint === 'voice' ? 'voice' : isOcrObj ? 'ocr' : 'import') : 'typed',
    type: isBusiness ? 'business' : 'personal',
    phones,
    emails,
    company: company.trim(),
    designation: designation.trim(),
    address: addressText ? { text: addressText } : {},
    links,
    tags,
    notes: '',
    source: sourceHint,
    ocrEngine,
    rawText,
    confidence: isOcrObj ? input.avgConfidence : 1,
  };
}
