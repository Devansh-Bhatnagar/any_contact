export const LOCAL_DB_SCHEMA_VERSION = 1;

export const LOCAL_DB_TABLES = {
  CONTACTS: 'contacts',
  OUTBOX: 'outbox',
  RECENTLY_REPLACED: 'recently_replaced',
  META: 'meta',
  SECURE_KV: 'secure_kv',
} as const;

export function generateUuidV4(): string {
  // RFC 4122 compliant UUID v4 generator (works in Hermes & Jest without native crypto)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
