import { ParsedContactDraft, ScannedContact } from './types';
import { phoneCompareKey } from '../parser/phoneUtils';

export interface DuplicateMatch {
  existing: ScannedContact;
  matchedPhone: string;
}

/**
 * Checks whether an incoming contact or draft matches any existing non-deleted contact by phone number.
 */
export function findDuplicateByPhone(
  candidatePhones: Array<{ number: string }>,
  existingContacts: ScannedContact[],
  excludeId?: string
): DuplicateMatch | null {
  const candidateKeys = new Set(
    candidatePhones.map((p) => phoneCompareKey(p.number)).filter(Boolean)
  );
  if (candidateKeys.size === 0) return null;

  for (const existing of existingContacts) {
    if (existing.deleted || existing.id === excludeId) continue;
    for (const p of existing.phones) {
      const key = phoneCompareKey(p.number);
      if (key && candidateKeys.has(key)) {
        return { existing, matchedPhone: p.number };
      }
    }
  }
  return null;
}

/**
 * Merges incoming fields into an existing contact without losing existing details.
 */
export function mergeContacts(
  existing: ScannedContact,
  incoming: ParsedContactDraft | ScannedContact
): ScannedContact {
  const now = new Date().toISOString();

  // Deduplicate phones by compare key
  const mergedPhones = [...existing.phones];
  const seenKeys = new Set(mergedPhones.map((p) => phoneCompareKey(p.number)));
  for (const p of incoming.phones || []) {
    const key = phoneCompareKey(p.number);
    if (key && !seenKeys.has(key) && mergedPhones.length < 5) {
      seenKeys.add(key);
      mergedPhones.push({ ...p, primary: false });
    }
  }
  if (mergedPhones.length > 0 && !mergedPhones.some((p) => p.primary)) {
    mergedPhones[0].primary = true;
  }

  // Deduplicate emails
  const mergedEmails = [...(existing.emails || [])];
  const seenEmails = new Set(mergedEmails.map((e) => e.address.toLowerCase()));
  for (const e of incoming.emails || []) {
    if (!seenEmails.has(e.address.toLowerCase()) && mergedEmails.length < 5) {
      seenEmails.add(e.address.toLowerCase());
      mergedEmails.push(e);
    }
  }

  // Deduplicate links
  const mergedLinks = [...(existing.links || [])];
  const seenUrls = new Set(mergedLinks.map((l) => l.url.toLowerCase()));
  for (const l of incoming.links || []) {
    if (!seenUrls.has(l.url.toLowerCase()) && mergedLinks.length < 10) {
      seenUrls.add(l.url.toLowerCase());
      mergedLinks.push(l);
    }
  }

  // Deduplicate tags
  const tagSet = new Set([
    ...(existing.tags || []).map((t) => t.toLowerCase()),
    ...(incoming.tags || []).map((t) => t.toLowerCase()),
  ]);

  const resolvedName = existing.name?.trim() || incoming.name?.trim() || '';
  const resolvedNameSource = existing.name?.trim()
    ? existing.nameSource
    : incoming.nameSource || existing.nameSource;

  return {
    ...existing,
    name: resolvedName,
    nameSource: resolvedNameSource,
    type: existing.type || incoming.type || 'business',
    phones: mergedPhones,
    emails: mergedEmails,
    company: existing.company || incoming.company || undefined,
    designation: existing.designation || incoming.designation || undefined,
    address:
      existing.address?.text || existing.address?.lat
        ? existing.address
        : incoming.address,
    links: mergedLinks,
    tags: Array.from(tagSet).slice(0, 20),
    photoUrl: existing.photoUrl || incoming.photoUrl,
    notes: [existing.notes, incoming.notes].filter(Boolean).join('\n').slice(0, 500) || undefined,
    version: existing.version + 1,
    syncStatus: 'pending',
    updatedAt: now,
  };
}

/**
 * Conflict resolution rule: Newest updatedAt wins automatically.
 * Returns { winner, loser } so loser can be retained for 7 days under "Recently replaced".
 */
export function resolveVersionConflict(
  localContact: ScannedContact,
  serverContact: ScannedContact
): { winner: ScannedContact; loser: ScannedContact } {
  const localTime = new Date(localContact.updatedAt).getTime();
  const serverTime = new Date(serverContact.updatedAt).getTime();

  if (serverTime >= localTime) {
    return {
      winner: { ...serverContact, syncStatus: 'synced' },
      loser: localContact,
    };
  }
  return {
    winner: {
      ...localContact,
      version: Math.max(localContact.version, serverContact.version) + 1,
      syncStatus: 'pending',
    },
    loser: serverContact,
  };
}
