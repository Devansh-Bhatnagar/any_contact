import * as XLSX from 'xlsx';
import { ParsedContactDraft } from '../contacts/types';
import { extractPhonesFromText, normalizeToE164 } from './phoneUtils';

export const MAX_EXCEL_IMPORT_ROWS = 5000;

export type ExcelTargetField =
  | 'ignore'
  | 'name'
  | 'phone'
  | 'phone2'
  | 'email'
  | 'company'
  | 'designation'
  | 'address'
  | 'notes'
  | 'type';

export interface ExcelColumnMapping {
  [columnHeader: string]: ExcelTargetField;
}

export interface ParsedExcelSheet {
  headers: string[];
  rows: Record<string, string>[];
  totalRows: number;
  truncated: boolean;
  suggestedMapping: ExcelColumnMapping;
}

const HEADER_ALIASES: Record<ExcelTargetField, string[]> = {
  name: ['name', 'full name', 'contact name', 'person', 'customer', 'client', 'first name'],
  phone: ['phone', 'mobile', 'mob', 'cell', 'telephone', 'tel', 'number', 'phone number', 'contact no', 'whatsapp'],
  phone2: ['phone 2', 'alternate', 'alt phone', 'secondary', 'office phone', 'landline'],
  email: ['email', 'e-mail', 'mail', 'email address'],
  company: ['company', 'business', 'shop', 'organization', 'org', 'firm', 'store'],
  designation: ['designation', 'title', 'role', 'position', 'job title'],
  address: ['address', 'location', 'city', 'area', 'street'],
  notes: ['notes', 'note', 'remarks', 'comment'],
  type: ['type', 'category', 'tag'],
  ignore: [],
};

export function suggestExcelColumnMapping(headers: string[]): ExcelColumnMapping {
  const mapping: ExcelColumnMapping = {};
  const usedTargets = new Set<ExcelTargetField>();

  for (const header of headers) {
    const norm = header.toLowerCase().trim().replace(/[_-]+/g, ' ');
    let matched: ExcelTargetField = 'ignore';

    for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<
      [ExcelTargetField, string[]]
    >) {
      if (field === 'ignore' || usedTargets.has(field)) continue;
      if (aliases.some((a) => norm === a || norm.includes(a))) {
        matched = field;
        usedTargets.add(field);
        break;
      }
    }
    mapping[header] = matched;
  }

  return mapping;
}

/**
 * Parses .xlsx, .xls, or .csv from base64 (or UTF-8 CSV string) up to 5,000 rows.
 */
export function parseExcelWorkbook(
  base64OrCsvText: string,
  isBase64 = true
): ParsedExcelSheet {
  const workbook = XLSX.read(base64OrCsvText, {
    type: isBase64 ? 'base64' : 'string',
  });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return {
      headers: [],
      rows: [],
      totalRows: 0,
      truncated: false,
      suggestedMapping: {},
    };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });

  const totalRows = rawObjects.length;
  const truncated = totalRows > MAX_EXCEL_IMPORT_ROWS;
  const limited = rawObjects.slice(0, MAX_EXCEL_IMPORT_ROWS);

  const headerSet = new Set<string>();
  const rows: Record<string, string>[] = limited.map((row) => {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      const key = String(k).trim();
      if (!key) continue;
      headerSet.add(key);
      clean[key] = String(v ?? '').trim();
    }
    return clean;
  });

  const headers = Array.from(headerSet);
  return {
    headers,
    rows,
    totalRows,
    truncated,
    suggestedMapping: suggestExcelColumnMapping(headers),
  };
}

/**
 * Converts mapped Excel rows into ParsedContactDraft items ready for bulk duplicate-merging & save.
 */
export function mapExcelRowsToContacts(
  rows: Record<string, string>[],
  mapping: ExcelColumnMapping
): { valid: ParsedContactDraft[]; skipped: number } {
  const valid: ParsedContactDraft[] = [];
  let skipped = 0;

  for (const row of rows) {
    let name = '';
    let phoneRaw = '';
    let phone2Raw = '';
    let email = '';
    let company = '';
    let designation = '';
    let address = '';
    let notes = '';
    let typeVal: 'personal' | 'business' = 'business';

    for (const [col, target] of Object.entries(mapping)) {
      const val = (row[col] || '').trim();
      if (!val || target === 'ignore') continue;
      if (target === 'name') name = val;
      else if (target === 'phone') phoneRaw = val;
      else if (target === 'phone2') phone2Raw = val;
      else if (target === 'email') email = val;
      else if (target === 'company') company = val;
      else if (target === 'designation') designation = val;
      else if (target === 'address') address = val;
      else if (target === 'notes') notes = val;
      else if (target === 'type') {
        typeVal = /personal/i.test(val) ? 'personal' : 'business';
      }
    }

    const phones = [];
    if (phoneRaw) {
      const n1 = normalizeToE164(phoneRaw);
      if (n1) phones.push({ number: n1, label: 'mobile' as const, primary: true });
      else {
        const extracted = extractPhonesFromText(phoneRaw);
        phones.push(...extracted);
      }
    }
    if (phone2Raw) {
      const n2 = normalizeToE164(phone2Raw);
      if (n2 && !phones.some((p) => p.number === n2)) {
        phones.push({ number: n2, label: 'work' as const, primary: phones.length === 0 });
      }
    }

    if (phones.length === 0) {
      skipped++;
      continue;
    }

    valid.push({
      name: name || company || phones[0].number,
      nameSource: 'import',
      type: company || designation ? typeVal : 'personal',
      phones: phones.slice(0, 5),
      emails: email && /@/.test(email) ? [{ address: email.toLowerCase(), label: 'work' }] : [],
      company,
      designation,
      address: address ? { text: address } : {},
      links: [],
      tags: ['excel-import'],
      notes,
      source: 'file',
      ocrEngine: 'none',
      rawText: '',
      confidence: 1,
    });
  }

  return { valid, skipped };
}
