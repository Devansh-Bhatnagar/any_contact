import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  RecentlyReplacedRecord,
  ScannedContact,
} from '../features/contacts/types';

const { LocalDbModule } = NativeModules;

const FALLBACK_CONTACTS_KEY = '@scan_contacts_fallback_contacts_v1';
const FALLBACK_META_KEY = '@scan_contacts_fallback_meta_v1';
const FALLBACK_REPLACED_KEY = '@scan_contacts_fallback_replaced_v1';
const FALLBACK_SECURE_KEY = '@scan_contacts_fallback_secure_v1';

function hasNativeDb(): boolean {
  return Platform.OS === 'android' && !!LocalDbModule && typeof LocalDbModule.upsertContact === 'function';
}

export class LocalDb {
  static async upsertContact(contact: ScannedContact): Promise<void> {
    const primaryPhone =
      contact.phones.find((p) => p.primary)?.number || contact.phones[0]?.number || '';
    if (hasNativeDb()) {
      await LocalDbModule.upsertContact(
        contact.id,
        contact.name || '',
        contact.company || '',
        contact.type,
        primaryPhone,
        JSON.stringify(contact.phones),
        JSON.stringify(contact),
        contact.syncStatus,
        contact.version,
        contact.deleted,
        contact.createdAt,
        contact.updatedAt
      );
      return;
    }

    const all = await this.getAllContacts(true);
    const idx = all.findIndex((c) => c.id === contact.id);
    if (idx >= 0) {
      all[idx] = contact;
    } else {
      all.unshift(contact);
    }
    await AsyncStorage.setItem(FALLBACK_CONTACTS_KEY, JSON.stringify(all));
  }

  static async getAllContacts(includeDeleted = false): Promise<ScannedContact[]> {
    if (hasNativeDb()) {
      const rows = await LocalDbModule.getAllContacts(includeDeleted);
      if (!Array.isArray(rows)) return [];
      const parsed: ScannedContact[] = [];
      for (const r of rows) {
        try {
          const obj = JSON.parse(r.payloadJson) as ScannedContact;
          obj.syncStatus = r.syncStatus || obj.syncStatus || 'pending';
          obj.version = typeof r.version === 'number' ? r.version : obj.version;
          obj.deleted = Boolean(r.deleted);
          parsed.push(obj);
        } catch {
          // Skip malformed record
        }
      }
      return parsed;
    }

    const raw = await AsyncStorage.getItem(FALLBACK_CONTACTS_KEY);
    if (!raw) return [];
    const list: ScannedContact[] = JSON.parse(raw);
    return includeDeleted ? list : list.filter((c) => !c.deleted);
  }

  static async getPendingSyncContacts(limit = 200): Promise<ScannedContact[]> {
    if (hasNativeDb()) {
      const list: string[] = await LocalDbModule.getPendingSyncContacts(limit);
      if (!Array.isArray(list)) return [];
      return list
        .map((s) => {
          try {
            return JSON.parse(s) as ScannedContact;
          } catch {
            return null;
          }
        })
        .filter((x): x is ScannedContact => x !== null);
    }

    const all = await this.getAllContacts(true);
    return all.filter((c) => c.syncStatus === 'pending').slice(0, limit);
  }

  static async markContactsSynced(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    if (hasNativeDb()) {
      await LocalDbModule.markContactsSynced(ids);
      return;
    }
    const idSet = new Set(ids);
    const all = await this.getAllContacts(true);
    const next = all.map((c) =>
      idSet.has(c.id) ? { ...c, syncStatus: 'synced' as const } : c
    );
    await AsyncStorage.setItem(FALLBACK_CONTACTS_KEY, JSON.stringify(next));
  }

  static async saveRecentlyReplaced(
    contactId: string,
    contact: ScannedContact
  ): Promise<void> {
    const id = `${contactId}-${Date.now()}`;
    const now = Date.now();
    if (hasNativeDb()) {
      await LocalDbModule.saveRecentlyReplaced(
        id,
        contactId,
        JSON.stringify(contact),
        now
      );
      return;
    }
    const existing = await this.getRecentlyReplaced();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const next = [
      { id, contactId, contact, replacedAt: now },
      ...existing.filter((r) => r.replacedAt >= sevenDaysAgo),
    ];
    await AsyncStorage.setItem(FALLBACK_REPLACED_KEY, JSON.stringify(next));
  }

  static async getRecentlyReplaced(): Promise<RecentlyReplacedRecord[]> {
    if (hasNativeDb()) {
      const rows = await LocalDbModule.getRecentlyReplaced();
      if (!Array.isArray(rows)) return [];
      return rows
        .map((r: any) => {
          try {
            return {
              id: r.id,
              contactId: r.contactId,
              contact: JSON.parse(r.payloadJson) as ScannedContact,
              replacedAt: r.replacedAt,
            };
          } catch {
            return null;
          }
        })
        .filter((x): x is RecentlyReplacedRecord => x !== null);
    }

    const raw = await AsyncStorage.getItem(FALLBACK_REPLACED_KEY);
    if (!raw) return [];
    const list: RecentlyReplacedRecord[] = JSON.parse(raw);
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return list.filter((r) => r.replacedAt >= sevenDaysAgo);
  }

  static async setMeta(key: string, value: string): Promise<void> {
    if (hasNativeDb()) {
      await LocalDbModule.setMeta(key, value);
      return;
    }
    const raw = await AsyncStorage.getItem(FALLBACK_META_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[key] = value;
    await AsyncStorage.setItem(FALLBACK_META_KEY, JSON.stringify(map));
  }

  static async getMeta(key: string): Promise<string | null> {
    if (hasNativeDb()) {
      return await LocalDbModule.getMeta(key);
    }
    const raw = await AsyncStorage.getItem(FALLBACK_META_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return typeof map[key] === 'string' ? map[key] : null;
  }

  static async setSecureItem(key: string, value: string): Promise<void> {
    if (hasNativeDb()) {
      await LocalDbModule.setSecureItem(key, value);
      return;
    }
    const raw = await AsyncStorage.getItem(FALLBACK_SECURE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[key] = value;
    await AsyncStorage.setItem(FALLBACK_SECURE_KEY, JSON.stringify(map));
  }

  static async getSecureItem(key: string): Promise<string | null> {
    if (hasNativeDb()) {
      return await LocalDbModule.getSecureItem(key);
    }
    const raw = await AsyncStorage.getItem(FALLBACK_SECURE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return typeof map[key] === 'string' ? map[key] : null;
  }

  static async removeSecureItem(key: string): Promise<void> {
    if (hasNativeDb()) {
      await LocalDbModule.removeSecureItem(key);
      return;
    }
    const raw = await AsyncStorage.getItem(FALLBACK_SECURE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw);
    delete map[key];
    await AsyncStorage.setItem(FALLBACK_SECURE_KEY, JSON.stringify(map));
  }

  static async clearAll(): Promise<void> {
    if (hasNativeDb()) {
      await LocalDbModule.clearAllLocalData();
      return;
    }
    await Promise.all([
      AsyncStorage.removeItem(FALLBACK_CONTACTS_KEY),
      AsyncStorage.removeItem(FALLBACK_META_KEY),
      AsyncStorage.removeItem(FALLBACK_REPLACED_KEY),
      AsyncStorage.removeItem(FALLBACK_SECURE_KEY),
    ]);
  }
}
