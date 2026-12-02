export type ContactType = 'personal' | 'business';
export type NameSource = 'typed' | 'voice' | 'photo' | 'ocr' | 'import';
export type PhoneLabel = 'mobile' | 'work' | 'home' | 'other';
export type LinkType = 'website' | 'instagram' | 'facebook' | 'linkedin' | 'youtube' | 'other';
export type ContactSource =
  | 'camera'
  | 'voice'
  | 'gallery'
  | 'share'
  | 'file'
  | 'qr'
  | 'link'
  | 'nfc'
  | 'location'
  | 'social'
  | 'manual'
  | 'phonebook';
export type OcrEngine = 'mlkit' | 'tesseract' | 'cloud' | 'none';
export type SyncStatus = 'pending' | 'synced';

export interface ContactPhone {
  number: string; // E.164 or normalized
  label: PhoneLabel;
  primary: boolean;
}

export interface ContactEmail {
  address: string;
  label: string;
}

export interface ContactAddress {
  text?: string;
  lat?: number;
  lng?: number;
}

export interface ContactLink {
  type: LinkType;
  url: string;
}

export interface ScannedContact {
  id: string; // UUID v4 generated on device
  name: string;
  nameSource: NameSource;
  type: ContactType;
  phones: ContactPhone[];
  emails: ContactEmail[];
  company?: string;
  designation?: string;
  address?: ContactAddress;
  links: ContactLink[];
  tags: string[];
  photoUrl?: string; // local file:// or uploaded HTTPS URL (compressed <= 200KB)
  source: ContactSource;
  ocrEngine?: OcrEngine;
  notes?: string;
  version: number;
  deleted: boolean;
  syncStatus: SyncStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OcrBoxFrame {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface OcrLine {
  text: string;
  confidence?: number;
  frame?: OcrBoxFrame;
}

export interface OcrBlock {
  text: string;
  script?: string;
  frame?: OcrBoxFrame;
  lines: OcrLine[];
}

export interface OcrImageMetrics {
  width: number;
  height: number;
  meanBrightness: number;
  sharpnessScore: number;
  isDark: boolean;
  isBlurry: boolean;
}

export interface OcrDetectedScripts {
  latin: boolean;
  devanagari: boolean;
  telugu: boolean;
}

export interface OcrRawResult {
  rawText: string;
  blocks: OcrBlock[];
  qrCodes?: string[];
  engine: OcrEngine;
  avgConfidence: number;
  durationMs: number;
  rotationApplied?: number;
  imageMetrics?: OcrImageMetrics;
  detectedScripts?: OcrDetectedScripts;
}

export interface ParsedContactDraft {
  name: string;
  nameSource: NameSource;
  type: ContactType;
  phones: ContactPhone[];
  emails: ContactEmail[];
  company: string;
  designation: string;
  address: ContactAddress;
  links: ContactLink[];
  tags: string[];
  notes: string;
  photoUrl?: string;
  source: ContactSource;
  ocrEngine: OcrEngine;
  rawText: string;
  confidence: number;
}

export interface RecentlyReplacedRecord {
  id: string;
  contactId: string;
  contact: ScannedContact;
  replacedAt: number;
}
