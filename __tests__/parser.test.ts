import {
  convertIndicDigitsToAscii,
  extractPhonesFromText,
  isValidPhoneNumber,
  normalizeToE164,
  phoneCompareKey,
  spokenWordsToDigits,
} from '../src/features/parser/phoneUtils';
import { parseContactInput } from '../src/features/parser/contactParser';
import { generateVCard30, parseMecard, parseVCards } from '../src/features/parser/vcard';
import {
  mapExcelRowsToContacts,
  parseExcelWorkbook,
  suggestExcelColumnMapping,
} from '../src/features/parser/excel';
import {
  findDuplicateByPhone,
  mergeContacts,
  resolveVersionConflict,
} from '../src/features/contacts/dedupe';
import { ScannedContact } from '../src/features/contacts/types';
import * as XLSX from 'xlsx';

describe('phoneUtils', () => {
  it('converts Telugu and Devanagari digits to ASCII', () => {
    expect(convertIndicDigitsToAscii('౯౮౪౮౦౧౨౩౪౫')).toBe('9848012345');
    expect(convertIndicDigitsToAscii('९८४८०१२३४५')).toBe('9848012345');
  });

  it('converts spoken words including double/triple to digits', () => {
    const out = spokenWordsToDigits('Ramu, number nine eight four eight zero double one two three four');
    expect(out).toContain('9848011234');
  });

  it('normalizes Indian mobile, 0-prefixed, and +91 numbers to E.164', () => {
    expect(normalizeToE164('98480 12345')).toBe('+919848012345');
    expect(normalizeToE164('09848012345')).toBe('+919848012345');
    expect(normalizeToE164('+91-98480-12345')).toBe('+919848012345');
    expect(normalizeToE164('040-23456789')).toBe('+914023456789');
  });

  it('repairs OCR digit confusion inside phone numbers and handles slash suffix', () => {
    const phones = extractPhonesFromText('Mob: +91 9848O 12345 / 46\nGSTIN: 36ABCDE1234F1Z5');
    expect(phones.length).toBe(2);
    expect(phones[0].number).toBe('+919848012345');
    expect(phones[1].number).toBe('+919848012346');
  });

  it('validates phone numbers accurately', () => {
    expect(isValidPhoneNumber('+919848012345')).toBe(true);
    expect(isValidPhoneNumber('9848012345')).toBe(true);
    expect(isValidPhoneNumber('1234')).toBe(false);
    expect(phoneCompareKey('+91 98480-12345')).toBe('9848012345');
  });

  it('extracts multiple numbers without merging pincodes or adjacent numbers', () => {
    const phones = extractPhonesFromText(
      'Hyderabad - 500081  +91 (0) 98480 12345  99890 54321\nPh: 23456789'
    );
    expect(phones.map((p) => p.number)).toEqual([
      '+919848012345',
      '+919989054321',
      '+9123456789',
    ]);
  });
});

describe('contactParser', () => {
  it('parses a standard Indian visiting card accurately with spatial blocks', () => {
    const draft = parseContactInput(
      {
        rawText:
          'SRI SAI INFRA PROJECTS PVT LTD\nRamesh Kumar\nManaging Director\nM: +91 98480 12345 | O: 040-23456789\nramesh@srisaiinfra.com\nwww.srisaiinfra.com\nPlot No 45, Madhapur, Hyderabad - 500081',
        engine: 'mlkit',
        avgConfidence: 0.94,
        durationMs: 320,
        blocks: [
          {
            text: 'SRI SAI INFRA PROJECTS PVT LTD',
            frame: { left: 10, top: 10, right: 500, bottom: 50, width: 490, height: 40 },
            lines: [
              {
                text: 'SRI SAI INFRA PROJECTS PVT LTD',
                frame: { left: 10, top: 10, right: 500, bottom: 50, width: 490, height: 40 },
              },
            ],
          },
          {
            text: 'Ramesh Kumar\nManaging Director',
            frame: { left: 10, top: 70, right: 300, bottom: 130, width: 290, height: 60 },
            lines: [
              {
                text: 'Ramesh Kumar',
                frame: { left: 10, top: 70, right: 250, bottom: 100, width: 240, height: 30 },
              },
              {
                text: 'Managing Director',
                frame: { left: 10, top: 105, right: 260, bottom: 128, width: 250, height: 23 },
              },
            ],
          },
          {
            text: 'M: +91 98480 12345 | O: 040-23456789\nramesh@srisaiinfra.com\nwww.srisaiinfra.com\nPlot No 45, Madhapur, Hyderabad - 500081',
            lines: [
              { text: 'M: +91 98480 12345 | O: 040-23456789' },
              { text: 'ramesh@srisaiinfra.com' },
              { text: 'www.srisaiinfra.com' },
              { text: 'Plot No 45, Madhapur, Hyderabad - 500081' },
            ],
          },
        ],
      },
      'camera'
    );

    expect(draft.company).toBe('SRI SAI INFRA PROJECTS PVT LTD');
    expect(draft.name).toBe('Ramesh Kumar');
    expect(draft.designation).toBe('Managing Director');
    expect(draft.phones[0].number).toBe('+919848012345');
    expect(draft.phones[1].number).toBe('+914023456789');
    expect(draft.emails[0].address).toBe('ramesh@srisaiinfra.com');
    expect(draft.links[0].url).toBe('https://www.srisaiinfra.com');
    expect(draft.address.text).toContain('500081');
    expect(draft.type).toBe('business');
  });

  it('parses voice transcript ("Ramu, number 98480 12345")', () => {
    const draft = parseContactInput('Ramu, number nine eight four eight zero one two three four five', 'voice');
    expect(draft.name).toBe('Ramu');
    expect(draft.phones[0].number).toBe('+919848012345');
    expect(draft.nameSource).toBe('voice');
  });

  it('parses social link and pre-fills name from profile URL', () => {
    const draft = parseContactInput('https://www.instagram.com/kiran.sweets/', 'social');
    expect(draft.name).toBe('Kiran Sweets');
    expect(draft.links[0].type).toBe('instagram');
  });

  it('parses tel:, mailto:, and geo: links', () => {
    const telDraft = parseContactInput('tel:+919848012345', 'link');
    expect(telDraft.phones[0].number).toBe('+919848012345');

    const geoDraft = parseContactInput('geo:17.385,78.486?q=Balaji+Kirana', 'location');
    expect(geoDraft.address.lat).toBe(17.385);
    expect(geoDraft.name).toBe('Balaji Kirana');
  });

  it('distinguishes ALL-CAPS shop/company header from smaller person name and email hint', () => {
    const draft = parseContactInput(
      {
        rawText: 'SHREE BALAJI\nRamesh Agarwal\nramesh@shreebalaji.in\n+91 98480 12345',
        engine: 'mlkit',
        avgConfidence: 0.9,
        durationMs: 120,
        blocks: [
          {
            text: 'SHREE BALAJI',
            frame: { left: 20, top: 10, right: 400, bottom: 70, width: 380, height: 60 },
            lines: [
              {
                text: 'SHREE BALAJI',
                frame: { left: 20, top: 10, right: 400, bottom: 70, width: 380, height: 60 },
              },
            ],
          },
          {
            text: 'Ramesh Agarwal',
            frame: { left: 20, top: 90, right: 260, bottom: 120, width: 240, height: 30 },
            lines: [
              {
                text: 'Ramesh Agarwal',
                frame: { left: 20, top: 90, right: 260, bottom: 120, width: 240, height: 30 },
              },
            ],
          },
          {
            text: 'ramesh@shreebalaji.in\n+91 98480 12345',
            frame: { left: 20, top: 140, right: 300, bottom: 200, width: 280, height: 60 },
            lines: [
              {
                text: 'ramesh@shreebalaji.in',
                frame: { left: 20, top: 140, right: 260, bottom: 165, width: 240, height: 25 },
              },
              {
                text: '+91 98480 12345',
                frame: { left: 20, top: 170, right: 240, bottom: 195, width: 220, height: 25 },
              },
            ],
          },
        ],
      },
      'camera'
    );
    expect(draft.name).toBe('Ramesh Agarwal');
    expect(draft.company).toBe('SHREE BALAJI');
    expect(draft.phones[0].number).toBe('+919848012345');
  });

  it('stitches split horizontal spans and handles two-column layouts + role prefixes', () => {
    const twoCol = parseContactInput(
      {
        rawText: 'APEX DIGITAL\nVikram Verma\nPlot 12, Begumpet\nSales Manager\n+91 98480\n12345',
        engine: 'mlkit',
        avgConfidence: 0.92,
        durationMs: 150,
        blocks: [
          {
            text: 'APEX DIGITAL',
            frame: { left: 10, top: 10, right: 220, bottom: 50, width: 210, height: 40 },
            lines: [],
          },
          {
            text: 'Vikram Verma',
            frame: { left: 360, top: 10, right: 560, bottom: 40, width: 200, height: 30 },
            lines: [],
          },
          {
            text: 'Plot 12, Begumpet',
            frame: { left: 10, top: 60, right: 220, bottom: 85, width: 210, height: 25 },
            lines: [],
          },
          {
            text: 'Sales Manager',
            frame: { left: 360, top: 55, right: 540, bottom: 80, width: 180, height: 25 },
            lines: [],
          },
          {
            text: '+91 98480',
            frame: { left: 360, top: 100, right: 460, bottom: 125, width: 100, height: 25 },
            lines: [],
          },
          {
            text: '12345',
            frame: { left: 468, top: 100, right: 530, bottom: 125, width: 62, height: 25 },
            lines: [],
          },
        ],
      },
      'camera'
    );
    expect(twoCol.name).toBe('Vikram Verma');
    expect(twoCol.designation).toBe('Sales Manager');
    expect(twoCol.phones[0].number).toBe('+919848012345');

    const propDraft = parseContactInput('Prop: Suresh Gupta\nM: 98480 12345', 'camera');
    expect(propDraft.name).toBe('Suresh Gupta');
    expect(propDraft.designation).toBe('Prop');
    expect(propDraft.phones[0].number).toBe('+919848012345');

    const inlinePhoneName = parseContactInput('Rahul Sharma +91 98480 12345', 'camera');
    expect(inlinePhoneName.name).toBe('Rahul Sharma');
    expect(inlinePhoneName.phones[0].number).toBe('+919848012345');
  });
});

describe('vCard & Excel', () => {
  it('generates vCard 3.0 with privacy filter and parses back cleanly', () => {
    const contact: ScannedContact = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Suresh Reddy',
      nameSource: 'typed',
      type: 'business',
      phones: [
        { number: '+919848012345', label: 'mobile', primary: true },
        { number: '+919989012345', label: 'home', primary: false },
      ],
      emails: [{ address: 'suresh@reddy.in', label: 'work' }],
      company: 'Reddy Traders',
      designation: 'Proprietor',
      address: { text: 'MG Road, Vijayawada' },
      links: [],
      tags: [],
      notes: 'Private note',
      source: 'camera',
      version: 1,
      deleted: false,
      syncStatus: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const publicOnlyVcf = generateVCard30(contact, { includePrivateFields: false });
    expect(publicOnlyVcf).not.toContain('suresh@reddy.in');
    expect(publicOnlyVcf).not.toContain('Private note');
    expect(publicOnlyVcf).toContain('+919848012345');

    const fullVcf = generateVCard30(contact, { includePrivateFields: true });
    const parsed = parseVCards(fullVcf);
    expect(parsed[0].name).toBe('Suresh Reddy');
    expect(parsed[0].company).toBe('Reddy Traders');
    expect(parsed[0].phones).toHaveLength(2);
    expect(parsed[0].emails[0].address).toBe('suresh@reddy.in');
  });

  it('parses MECARD QR payload', () => {
    const draft = parseMecard('MECARD:N:Anitha;TEL:9848012345;ORG:Sri Lakshmi Silks;;');
    expect(draft?.name).toBe('Anitha');
    expect(draft?.company).toBe('Sri Lakshmi Silks');
    expect(draft?.phones[0].number).toBe('+919848012345');
  });

  it('parses Excel workbook and maps columns', () => {
    const ws = XLSX.utils.json_to_sheet([
      { 'Full Name': 'Kiran', Mobile: '9848012345', Company: 'Kiran Mart' },
      { 'Full Name': 'NoPhone', Mobile: '', Company: 'Skip Me' },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Contacts');
    const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });

    const sheet = parseExcelWorkbook(b64, true);
    expect(sheet.headers).toEqual(['Full Name', 'Mobile', 'Company']);
    const mapping = suggestExcelColumnMapping(sheet.headers);
    expect(mapping['Full Name']).toBe('name');
    expect(mapping['Mobile']).toBe('phone');

    const { valid, skipped } = mapExcelRowsToContacts(sheet.rows, mapping);
    expect(valid).toHaveLength(1);
    expect(skipped).toBe(1);
    expect(valid[0].phones[0].number).toBe('+919848012345');
  });
});

describe('dedupe & conflict resolution', () => {
  const baseContact: ScannedContact = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Venkat',
    nameSource: 'typed',
    type: 'business',
    phones: [{ number: '+919848012345', label: 'mobile', primary: true }],
    emails: [],
    links: [],
    tags: [],
    source: 'camera',
    version: 1,
    deleted: false,
    syncStatus: 'synced',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  };

  it('finds duplicates by normalized phone and merges without losing info', () => {
    const dup = findDuplicateByPhone([{ number: '09848012345' }], [baseContact]);
    expect(dup?.existing.id).toBe(baseContact.id);

    const merged = mergeContacts(baseContact, {
      name: '',
      nameSource: 'ocr',
      type: 'business',
      phones: [{ number: '+919989011111', label: 'work', primary: true }],
      emails: [{ address: 'venkat@biz.in', label: 'work' }],
      company: 'Venkat Hardware',
      designation: '',
      address: {},
      links: [],
      tags: ['hardware'],
      notes: '',
      source: 'camera',
      ocrEngine: 'mlkit',
      rawText: '',
      confidence: 0.9,
    });
    expect(merged.phones).toHaveLength(2);
    expect(merged.company).toBe('Venkat Hardware');
    expect(merged.emails[0].address).toBe('venkat@biz.in');
  });

  it('resolves version conflict with newest updatedAt winning', () => {
    const older = { ...baseContact, updatedAt: '2026-01-01T10:00:00.000Z', name: 'Old Name' };
    const newer = { ...baseContact, updatedAt: '2026-01-02T10:00:00.000Z', name: 'New Name' };
    const { winner, loser } = resolveVersionConflict(older, newer);
    expect(winner.name).toBe('New Name');
    expect(loser.name).toBe('Old Name');
  });
});
