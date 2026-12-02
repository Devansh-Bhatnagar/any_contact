import { LocalDb } from '../../db/localDb';
import { resolveVersionConflict } from '../contacts/dedupe';
import { ScannedContactsRepository } from '../contacts/repository';
import { ScannedContact } from '../contacts/types';
import {
  getStoredSyncSession,
  pullContactChanges,
  pushContactChanges,
  uploadLocalPhotoIfNeeded,
} from './api';

const LAST_SYNC_SINCE_KEY = 'last_sync_server_time';

// Backoff delays from spec: 5s, 30s, 2m, 10m, then every 30m
export const SYNC_BACKOFF_MS = [
  5_000,
  30_000,
  120_000,
  600_000,
  1_800_000,
];

let retryAttempt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let isSyncing = false;

export interface SyncRunResult {
  status: 'synced' | 'unauthenticated' | 'offline' | 'busy';
  pushed: number;
  pulled: number;
  conflictsResolved: number;
}

export async function runSyncNow(): Promise<SyncRunResult> {
  if (isSyncing) {
    return { status: 'busy', pushed: 0, pulled: 0, conflictsResolved: 0 };
  }

  const session = await getStoredSyncSession();
  if (!session.accessToken) {
    return { status: 'unauthenticated', pushed: 0, pulled: 0, conflictsResolved: 0 };
  }

  isSyncing = true;
  let pushed = 0;
  let pulled = 0;
  let conflictsResolved = 0;

  try {
    // 1. Push pending local changes in batches of up to 200
    const pending = await LocalDb.getPendingSyncContacts(200);
    if (pending.length > 0) {
      // Upload pending local photos first
      for (const item of pending) {
        if (item.photoUrl && item.photoUrl.startsWith('file://')) {
          const uploadedUrl = await uploadLocalPhotoIfNeeded(item.photoUrl);
          if (uploadedUrl) {
            item.photoUrl = uploadedUrl;
            await LocalDb.upsertContact(item);
          }
        }
      }

      const pushRes = await pushContactChanges(pending);
      if (pushRes.accepted.length > 0) {
        await LocalDb.markContactsSynced(pushRes.accepted);
        pushed += pushRes.accepted.length;
      }

      // Resolve 409/version conflicts: newest updatedAt wins; save loser for 7 days
      for (const conflict of pushRes.conflicts || []) {
        const localItem = pending.find((p) => p.id === conflict.id);
        if (!localItem) continue;
        const { winner, loser } = resolveVersionConflict(localItem, {
          ...(conflict.serverContact as ScannedContact),
          syncStatus: 'synced',
        });
        await LocalDb.saveRecentlyReplaced(winner.id, loser);
        await LocalDb.upsertContact(winner);
        conflictsResolved++;
      }
    }

    // 2. Pull remote changes using cursor paging
    const since = (await LocalDb.getMeta(LAST_SYNC_SINCE_KEY)) || undefined;
    let cursor: string | null = null;
    let latestServerTime = since;

    do {
      const pullRes = await pullContactChanges(since, cursor);
      for (const remote of pullRes.items || []) {
        await LocalDb.upsertContact({
          ...remote,
          syncStatus: 'synced',
        });
        pulled++;
      }
      cursor = pullRes.nextCursor;
      if (pullRes.serverTime) latestServerTime = pullRes.serverTime;
    } while (cursor);

    if (latestServerTime) {
      await LocalDb.setMeta(LAST_SYNC_SINCE_KEY, latestServerTime);
    }

    const remainingPending = await LocalDb.getPendingSyncContacts(1);
    if (remainingPending.length === 0) {
      await ScannedContactsRepository.clearUnsyncedTimestamp();
    }

    retryAttempt = 0;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }

    return { status: 'synced', pushed, pulled, conflictsResolved };
  } catch (err: any) {
    // Schedule exponential backoff retry
    scheduleNextRetry();
    if (err?.status === 401) {
      return { status: 'unauthenticated', pushed, pulled, conflictsResolved };
    }
    return { status: 'offline', pushed, pulled, conflictsResolved };
  } finally {
    isSyncing = false;
  }
}

export function scheduleNextRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  const delay = SYNC_BACKOFF_MS[Math.min(retryAttempt, SYNC_BACKOFF_MS.length - 1)];
  retryAttempt++;
  retryTimer = setTimeout(() => {
    runSyncNow().catch(() => undefined);
  }, delay);
}
