import { LocalDb } from '../../db/localDb';
import { generateUuidV4 } from '../../db/schema';
import { findDuplicateByPhone, mergeContacts } from './dedupe';
import { ParsedContactDraft, RecentlyReplacedRecord, ScannedContact } from './types';
import { NativeModules, Platform } from 'react-native';
import { requestWriteContactsPermission } from '../permissions/permissions';

const { ContactsModule } = NativeModules;

export interface BulkImportSummary {
  totalProcessed: number;
  created: number;
  merged: number;
  skipped: number;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const FIRST_UNSYNCED_AT_KEY = 'first_unsynced_at_ms';

export class ScannedContactsRepository {
  static async listAll(): Promise<ScannedContact[]> {
    return LocalDb.getAllContacts(false);
  }

  static async getById(id: string): Promise<ScannedContact | null> {
    const all = await LocalDb.getAllContacts(false);
    return all.find((c) => c.id === id) || null;
  }

  static async saveNewOrUpdated(
    draft: ParsedContactDraft,
    options: {
      existingId?: string;
      writeToDeviceContacts?: boolean;
    } = {}
  ): Promise<ScannedContact> {
    const now = new Date().toISOString();
    const existing = options.existingId ? await this.getById(options.existingId) : null;

    const contact: ScannedContact = existing
      ? {
          ...existing,
          name: draft.name.trim(),
          nameSource: draft.nameSource,
          type: draft.type,
          phones: draft.phones,
          emails: draft.emails,
          company: draft.company.trim() || undefined,
          designation: draft.designation.trim() || undefined,
          address: draft.address?.text || draft.address?.lat ? draft.address : undefined,
          links: draft.links,
          tags: draft.tags.map((t) => t.toLowerCase()),
          photoUrl: draft.photoUrl || existing.photoUrl,
          notes: draft.notes.trim() || undefined,
          version: existing.version + 1,
          syncStatus: 'pending',
          updatedAt: now,
        }
      : {
          id: generateUuidV4(),
          name: draft.name.trim(),
          nameSource: draft.nameSource,
          type: draft.type,
          phones: draft.phones,
          emails: draft.emails,
          company: draft.company.trim() || undefined,
          designation: draft.designation.trim() || undefined,
          address: draft.address?.text || draft.address?.lat ? draft.address : undefined,
          links: draft.links,
          tags: draft.tags.map((t) => t.toLowerCase()),
          photoUrl: draft.photoUrl,
          source: draft.source,
          ocrEngine: draft.ocrEngine,
          notes: draft.notes.trim() || undefined,
          version: 1,
          deleted: false,
          syncStatus: 'pending',
          createdAt: now,
          updatedAt: now,
        };

    await LocalDb.upsertContact(contact);
    await this.recordUnsyncedTimestampIfEmpty();

    if (options.writeToDeviceContacts && Platform.OS === 'android' && ContactsModule?.writeContactToPhone) {
      try {
        const granted = await requestWriteContactsPermission();
        if (granted) {
          await ContactsModule.writeContactToPhone({
            name: contact.name || contact.company || contact.phones[0]?.number || 'Contact',
            phones: contact.phones,
            email: contact.emails[0]?.address || '',
            company: contact.company || '',
            designation: contact.designation || '',
          });
        }
      } catch {
        // Optional device write-back never blocks local save
      }
    }

    return contact;
  }

  static async saveMerged(
    existing: ScannedContact,
    incoming: ParsedContactDraft
  ): Promise<ScannedContact> {
    await LocalDb.saveRecentlyReplaced(existing.id, existing);
    const merged = mergeContacts(existing, incoming);
    await LocalDb.upsertContact(merged);
    await this.recordUnsyncedTimestampIfEmpty();
    return merged;
  }

  static async softDelete(id: string): Promise<void> {
    const existing = await this.getById(id);
    if (!existing) return;
    const updated: ScannedContact = {
      ...existing,
      deleted: true,
      version: existing.version + 1,
      syncStatus: 'pending',
      updatedAt: new Date().toISOString(),
    };
    await LocalDb.upsertContact(updated);
    await this.recordUnsyncedTimestampIfEmpty();
  }

  /**
   * Bulk import (Excel / multi-vCard / phonebook): silently merges duplicates by phone number and returns summary.
   */
  static async bulkImport(drafts: ParsedContactDraft[]): Promise<BulkImportSummary> {
    const existingList = await LocalDb.getAllContacts(false);
    const workingList = [...existingList];

    let created = 0;
    let merged = 0;
    let skipped = 0;
    const now = new Date().toISOString();

    for (const draft of drafts) {
      if (!draft.phones || draft.phones.length === 0) {
        skipped++;
        continue;
      }

      const dup = findDuplicateByPhone(draft.phones, workingList);
      if (dup) {
        const updated = mergeContacts(dup.existing, draft);
        await LocalDb.upsertContact(updated);
        const idx = workingList.findIndex((c) => c.id === dup.existing.id);
        if (idx >= 0) workingList[idx] = updated;
        merged++;
      } else {
        const createdContact: ScannedContact = {
          id: generateUuidV4(),
          name: draft.name?.trim() || draft.company?.trim() || draft.phones[0].number,
          nameSource: draft.nameSource || 'import',
          type: draft.type || 'business',
          phones: draft.phones,
          emails: draft.emails || [],
          company: draft.company?.trim() || undefined,
          designation: draft.designation?.trim() || undefined,
          address: draft.address?.text ? draft.address : undefined,
          links: draft.links || [],
          tags: (draft.tags || []).map((t) => t.toLowerCase()),
          photoUrl: draft.photoUrl,
          source: draft.source || 'file',
          ocrEngine: 'none',
          notes: draft.notes?.trim() || undefined,
          version: 1,
          deleted: false,
          syncStatus: 'pending',
          createdAt: now,
          updatedAt: now,
        };
        await LocalDb.upsertContact(createdContact);
        workingList.unshift(createdContact);
        created++;
      }
    }

    if (created > 0 || merged > 0) {
      await this.recordUnsyncedTimestampIfEmpty();
    }

    return {
      totalProcessed: drafts.length,
      created,
      merged,
      skipped,
    };
  }

  static async getRecentlyReplaced(): Promise<RecentlyReplacedRecord[]> {
    return LocalDb.getRecentlyReplaced();
  }

  static async recordUnsyncedTimestampIfEmpty(): Promise<void> {
    const existing = await LocalDb.getMeta(FIRST_UNSYNCED_AT_KEY);
    if (!existing) {
      await LocalDb.setMeta(FIRST_UNSYNCED_AT_KEY, String(Date.now()));
    }
  }

  static async clearUnsyncedTimestamp(): Promise<void> {
    await LocalDb.setMeta(FIRST_UNSYNCED_AT_KEY, '');
  }

  /**
   * Returns true if local changes have been pending backup for >= 7 days.
   */
  static async shouldShowConnectBackupBanner(): Promise<boolean> {
    const pending = await LocalDb.getPendingSyncContacts(1);
    if (pending.length === 0) return false;
    const raw = await LocalDb.getMeta(FIRST_UNSYNCED_AT_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || ts <= 0) return false;
    return Date.now() - ts >= SEVEN_DAYS_MS;
  }
}
