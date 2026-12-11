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
  next: SnapshotEnvelope & { cursor?: number } = envelope();
  readonly asked: number[] = [];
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

  async pull(cursor: number): Promise<SnapshotEnvelope> {
    this.pulls++;
    this.asked.push(cursor);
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

  // The remote won the merge, so the local copy is the stale one: pushing it
  // would put the older version over the newer in the cloud, or bring a song
  // another device deleted back to life.
  it('does not push a local row the remote just beat', async () => {
    const { db, backend, sync } = await setup();
    await sync.init();
    const t = Date.now();
    await db.songs.put(song('a', t + 1000, { name: 'mine' }));
    await db.songs.put(song('b', t + 1000));

    backend.pushed.length = 0;
    backend.next = envelope({
      songs: [song('a', t + 2000, { name: 'theirs', deletedAt: t + 2000 })],
    });
    await sync.syncNow();

    const sent = backend.pushed.flatMap((p) => p.data.songs.map((s) => s.id));
    expect(sent).toEqual(['b']);
    expect((await db.songs.get('a'))?.deletedAt).toBe(t + 2000);
  });

  it('pushes a write made while the pull was on the network', async () => {
    const { backend, sync, songs } = await setup();
    await sync.init();

    backend.pushed.length = 0;
    backend.hold();
    const cycle = sync.syncNow();
    await settle();
    await songs.upsert(song('late', Date.now() + 1000));
    backend.open();
    await cycle;

    const sent = backend.pushed.flatMap((p) => p.data.songs.map((s) => s.id));
    expect(sent).toContain('late');
  });

  // The cursor is the server's arrival stamp, handed back by the pull. Asking
  // by this device's clock skipped every row that was edited before the last
  // sync but reached the server after it.
  it('asks the next pull from the cursor the last one returned', async () => {
    const { backend, sync } = await setup();
    backend.next = { ...envelope(), cursor: 555 };
    await sync.init();
    await sync.syncNow();
    expect(backend.asked).toEqual([0, 555]);
  });

  it('pulls everything again when sync is turned on', async () => {
    const { backend, sync } = await setup();
    backend.next = { ...envelope(), cursor: 555 };
    await sync.init();
    await sync.setAutoSync(true);
    expect(backend.asked).toEqual([0, 0]);
  });

  // Leaving the window flushes. When a cycle was already running, the flush was
  // dropped, and that cycle had read the library before the last edit: the
  // edit stayed here until some later focus, blur or write.
  it('runs a sync asked for during a running one, after it', async () => {
    const { backend, sync, songs } = await setup();
    await sync.init();

    backend.pushed.length = 0;
    backend.hold();
    const cycle = sync.syncNow();
    await settle();
    await songs.upsert(song('late', Date.now() + 1000));
    const flushed = sync.flush();
    backend.open();
    await Promise.all([cycle, flushed]);

    expect(backend.pulls).toBe(3);
    const sent = backend.pushed.flatMap((p) => p.data.songs.map((s) => s.id));
    expect(sent).toContain('late');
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

// "Changed since the last sync" compares a row's time with this device's clock.
// A row from a device whose clock runs ahead looked new here until this clock
// caught up: the leave-page warning showed, and the row went back up.
describe('SyncService — another device whose clock runs ahead', () => {
  const HOUR = 3_600_000;

  it('does not count its rows as unsynced here', async () => {
    const { backend, sync } = await setup();
    await sync.init();

    backend.next = envelope({ songs: [song('r', Date.now() + HOUR)] });
    await sync.syncNow();

    expect(sync.hasUnsynced()).toBe(false);
  });

  it('never pushes its rows back once the pull has passed them', async () => {
    const { backend, sync } = await setup();
    await sync.init();
    backend.next = envelope({ songs: [song('r', Date.now() + HOUR)] });
    await sync.syncNow();

    backend.pushed.length = 0;
    await sync.syncNow();

    const sent = backend.pushed.flatMap((p) => p.data.songs.map((s) => s.id));
    expect(sent).not.toContain('r');
  });

  it('still pushes a local edit of such a row', async () => {
    const { backend, sync, songs } = await setup();
    await sync.init();
    backend.next = envelope({ songs: [song('r', Date.now() + HOUR)] });
    await sync.syncNow();

    await songs.upsert(song('r', Date.now() + 2 * HOUR, { name: 'mine' }));
    backend.pushed.length = 0;
    await sync.syncNow();

    const sent = backend.pushed.flatMap((p) => p.data.songs);
    expect(sent.map((s) => s.name)).toContain('mine');
  });
});
