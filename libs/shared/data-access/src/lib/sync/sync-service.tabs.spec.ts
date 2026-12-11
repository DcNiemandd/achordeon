// Two tabs of the app share one IndexedDB but not their memory. A save in one
// went unseen in the other, whose open editor then saved its older copy over it.

import 'fake-indexeddb/auto';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ACHORDEON_URL,
  SCHEMA_VERSION,
  type SnapshotEnvelope,
  type Song,
} from '@achordeon/shared/domain';
import { AchordeonDb } from '../persistence/db';
import {
  ACHORDEON_DB,
  SONG_REPOSITORY,
  SONGBOOK_REPOSITORY,
} from '../stores/repositories';
import { SongStore } from '../stores/song-store';
import { AuthService } from '../auth/auth-service';
import { SupabaseSyncBackend } from './supabase-backend';
import { DriveSyncBackend } from './drive-backend';
import { ROW_CHANNEL, type RowChannel } from './row-channel';
import { SyncService, type PulledRows } from './sync-service';

let dbSeq = 0;

const song = (id: string, updatedAt: number): Song => ({
  id,
  name: id,
  content: '',
  favorite: false,
  settings: {},
  cache: { title: id, subtitle: '' },
  createdAt: 1,
  updatedAt,
  deletedAt: null,
});

async function setup(remote: Song[] = []) {
  const db = new AchordeonDb(`sync-tabs-${dbSeq++}`);
  const posted: PulledRows[] = [];
  let fromOtherTab: (rows: PulledRows) => void = () => undefined;
  const channel: RowChannel = {
    post: (rows) => void posted.push(rows),
    listen: (listener) => (fromOtherTab = listener),
  };
  const envelope = (): SnapshotEnvelope => ({
    app: ACHORDEON_URL,
    schemaVersion: SCHEMA_VERSION,
    deviceId: 'supabase',
    updatedAt: 1,
    data: { user: [], songs: remote, songbooks: [] },
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ACHORDEON_DB, useValue: db },
      { provide: ROW_CHANNEL, useValue: channel },
      {
        provide: AuthService,
        useValue: {
          isSignedIn: computed(() => true),
          isPro: signal(remote.length > 0).asReadonly(),
          user: computed(() => ({ id: 'uid' })),
        },
      },
      {
        provide: SupabaseSyncBackend,
        useValue: {
          id: 'supabase' as const,
          pull: async () => envelope(),
          push: async () => undefined,
        },
      },
      { provide: DriveSyncBackend, useValue: { id: 'drive' as const } },
    ],
  });
  const sync = TestBed.inject(SyncService);
  await sync.init();
  return {
    db,
    sync,
    posted,
    fromOtherTab: (rows: PulledRows) => fromOtherTab(rows),
  };
}

describe('SyncService — other tabs', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('tells other tabs which song a save wrote', async () => {
    const t = await setup();

    await TestBed.inject(SONG_REPOSITORY).put(song('a', 5));

    expect(t.posted).toContainEqual({ songs: ['a'], songbooks: [] });
  });

  it('tells other tabs which songbook a delete wrote', async () => {
    const t = await setup();

    await TestBed.inject(SONGBOOK_REPOSITORY).softDelete('b', 5);

    expect(t.posted).toContainEqual({ songs: [], songbooks: ['b'] });
  });

  it('takes in a save from another tab like a pull', async () => {
    const t = await setup();
    const told: PulledRows[] = [];
    t.sync.onPulled((rows) => told.push(rows));
    const refresh = jest.spyOn(TestBed.inject(SongStore), 'refresh');
    // The other tab's write, in the shared database.
    await t.db.songs.put(song('a', 5));

    t.fromOtherTab({ songs: ['a'], songbooks: [] });
    await new Promise((r) => setTimeout(r, 0));

    expect(told).toEqual([{ songs: ['a'], songbooks: [] }]);
    // The library list re-reads its window, so it shows the other tab's edit.
    expect(refresh).toHaveBeenCalled();
  });

  it('never sends back what it heard from another tab', async () => {
    const t = await setup();
    await t.db.songs.put(song('a', 5));

    t.fromOtherTab({ songs: ['a'], songbooks: [] });
    await new Promise((r) => setTimeout(r, 0));

    expect(t.posted).toEqual([]);
  });

  // A pull writes the database directly, past the repository, so a tab that
  // did not run the pull would not hear of it either.
  it('tells other tabs what a pull wrote', async () => {
    const t = await setup([song('r', 9)]);
    await t.sync.syncNow();

    expect(t.posted).toContainEqual({ songs: ['r'], songbooks: [] });
  });
});
