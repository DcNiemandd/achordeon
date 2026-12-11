// Regression guard: a song written from anywhere reaches the cloud on its own.
//
// Starring a song in the library list saved it, counted it as unsynced, and then
// waited: nothing scheduled a push, so the "you have unsynced changes" warning
// stood over the tab until the window happened to lose focus. Every screen that
// writes a song had to remember to ask for the push, and the list did not.

import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import {
  ACHORDEON_URL,
  SCHEMA_VERSION,
  type SnapshotEnvelope,
  type Song,
} from '@achordeon/shared/domain';
import { AchordeonDb } from '../persistence/db';
import { ACHORDEON_DB } from '../stores/repositories';
import { SongStore } from '../stores/song-store';
import { AuthService } from '../auth/auth-service';
import { SupabaseSyncBackend } from './supabase-backend';
import { DriveSyncBackend } from './drive-backend';
import { SyncService } from './sync-service';

let dbSeq = 0;

async function until(check: () => boolean, ms = 6000): Promise<void> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const song: Song = {
  id: 'song-1',
  name: 'One',
  content: '* One',
  favorite: false,
  settings: {},
  cache: { title: 'One', subtitle: '' },
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
};

describe('SyncService — a song write pushes itself', () => {
  it('pushes a starred song without a flush, and the warning clears', async () => {
    const db = new AchordeonDb(`sync-song-writes-${dbSeq++}`);
    const pushed: SnapshotEnvelope[] = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: ACHORDEON_DB, useValue: db },
        {
          provide: AuthService,
          useValue: {
            isSignedIn: () => true,
            isPro: () => true,
            user: () => ({ id: 'uid' }),
          },
        },
        {
          provide: SupabaseSyncBackend,
          useValue: {
            id: 'supabase' as const,
            pull: async (): Promise<SnapshotEnvelope> => ({
              app: ACHORDEON_URL,
              schemaVersion: SCHEMA_VERSION,
              deviceId: 'supabase',
              updatedAt: 1,
              data: { user: [], songs: [], songbooks: [] },
            }),
            push: async (snapshot: SnapshotEnvelope) => {
              pushed.push(snapshot);
            },
          },
        },
        { provide: DriveSyncBackend, useValue: { id: 'drive' as const } },
      ],
    });
    const sync = TestBed.inject(SyncService);
    const songs = TestBed.inject(SongStore);
    await sync.init();
    pushed.length = 0;

    await songs.upsert({ ...song, favorite: true, updatedAt: Date.now() });
    await until(() => sync.hasUnsynced());
    expect(sync.hasUnsynced()).toBe(true);

    // No flush, no blur: the write alone is enough.
    await until(() => pushed.length > 0 && !sync.hasUnsynced());
    const sent = pushed.flatMap((p) => p.data.songs);
    expect(sent.map((s) => [s.id, s.favorite])).toEqual([['song-1', true]]);
    expect(sync.hasUnsynced()).toBe(false);
  }, 10000);
});
