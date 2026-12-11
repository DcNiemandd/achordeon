// One sync cycle against writes that land while it runs.
//
// A cycle reads the library, waits on the network, then writes. Anything the
// user saves during that wait must survive the cycle and still reach the cloud.

import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import {
  ACHORDEON_URL,
  SCHEMA_VERSION,
  type SnapshotData,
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

function song(id: string, updatedAt: number, over: Partial<Song> = {}): Song {
  return {
    id,
    name: id,
    content: `* ${id}`,
    favorite: false,
    settings: {},
    cache: { title: id, subtitle: '' },
    createdAt: 1,
    updatedAt,
    deletedAt: null,
    ...over,
  };
}

function envelope(data: Partial<SnapshotData> = {}): SnapshotEnvelope {
  return {
    app: ACHORDEON_URL,
    schemaVersion: SCHEMA_VERSION,
    deviceId: 'supabase',
    updatedAt: 1,
    data: { user: [], songs: [], songbooks: [], ...data },
  };
}

/** A backend whose next pull waits until the test lets it answer. */
class FakeBackend {
  readonly id = 'supabase' as const;
  readonly pushed: SnapshotEnvelope[] = [];
  next: SnapshotEnvelope = envelope();
  private gate: Promise<void> | null = null;
  private release: (() => void) | null = null;
  pulls = 0;

  hold(): void {
    this.gate = new Promise((resolve) => (this.release = resolve));
  }

  open(): void {
    this.release?.();
    this.gate = null;
  }

  async pull(): Promise<SnapshotEnvelope> {
    this.pulls++;
    if (this.gate) await this.gate;
    const out = this.next;
    this.next = envelope();
    return out;
  }

  async push(snapshot: SnapshotEnvelope): Promise<void> {
    this.pushed.push(snapshot);
  }
}

async function setup() {
  const db = new AchordeonDb(`sync-cycle-${dbSeq++}`);
  const backend = new FakeBackend();
  TestBed.resetTestingModule();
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
      { provide: SupabaseSyncBackend, useValue: backend },
      { provide: DriveSyncBackend, useValue: { id: 'drive' as const } },
    ],
  });
  const sync = TestBed.inject(SyncService);
  const songs = TestBed.inject(SongStore);
  return { db, backend, sync, songs };
}

/** Let a cycle reach its network wait. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

describe('SyncService — one cycle against concurrent writes', () => {
  it('keeps a write made while the pull is on the network', async () => {
    const { db, backend, sync, songs } = await setup();
    await db.songs.put(song('a', 100));
    await sync.init();

    backend.hold();
    const cycle = sync.syncNow();
    await settle();

    // Starred while the cycle waits on the network.
    const starredAt = Date.now() + 1000;
    await songs.upsert(song('a', starredAt, { favorite: true }));
    backend.open();
    await cycle;

    const stored = await db.songs.get('a');
    expect(stored?.favorite).toBe(true);
    expect(stored?.updatedAt).toBe(starredAt);
  });

  it('still takes a newer remote row', async () => {
    const { db, backend, sync } = await setup();
    await db.songs.put(song('a', 100));
    await sync.init();

    backend.next = envelope({ songs: [song('a', 200, { name: 'theirs' })] });
    await sync.syncNow();

    expect((await db.songs.get('a'))?.name).toBe('theirs');
  });
});
