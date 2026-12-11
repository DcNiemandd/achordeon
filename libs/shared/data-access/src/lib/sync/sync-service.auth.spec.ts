// Sync follows the account as it changes during a session: signing in, the
// plan arriving, signing out, and a switch in the middle of a cycle.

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
import { ACHORDEON_DB } from '../stores/repositories';
import { AuthService } from '../auth/auth-service';
import { SupabaseSyncBackend } from './supabase-backend';
import { DriveSyncBackend } from './drive-backend';
import { SyncService } from './sync-service';

let dbSeq = 0;

const empty = (): SnapshotEnvelope => ({
  app: ACHORDEON_URL,
  schemaVersion: SCHEMA_VERSION,
  deviceId: 'supabase',
  updatedAt: 1,
  data: { user: [], songs: [], songbooks: [] },
});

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

async function setup(start: { uid: string | null; isPro: boolean }) {
  const db = new AchordeonDb(`sync-auth-${dbSeq++}`);
  const uid = signal<string | null>(start.uid);
  const plan = signal(start.isPro);
  const pushed: SnapshotEnvelope[] = [];
  let gate: Promise<void> | null = null;
  let release = () => undefined as void;
  let pulls = 0;
  const backend = {
    id: 'supabase' as const,
    pull: async () => {
      pulls++;
      if (gate) await gate;
      return empty();
    },
    push: async (s: SnapshotEnvelope) => void pushed.push(s),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ACHORDEON_DB, useValue: db },
      {
        provide: AuthService,
        useValue: {
          isSignedIn: computed(() => uid() !== null),
          isPro: plan.asReadonly(),
          user: computed(() => (uid() ? { id: uid() } : null)),
        },
      },
      { provide: SupabaseSyncBackend, useValue: backend },
      { provide: DriveSyncBackend, useValue: { id: 'drive' as const } },
    ],
  });
  const sync = TestBed.inject(SyncService);
  return {
    db,
    sync,
    uid,
    plan,
    pushed,
    pulls: () => pulls,
    hold: () => (gate = new Promise<void>((r) => (release = r))),
    open: () => {
      gate = null;
      release();
    },
  };
}

/** Let effects and the cycles they start run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    TestBed.tick();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('SyncService — following the account', () => {
  // Signing in with email and password does not reload the page. Sync read the
  // plan once at boot (free, as a guest) and stayed off for the session.
  it('turns on and syncs when a Pro account signs in mid-session', async () => {
    const t = await setup({ uid: null, isPro: false });
    await t.sync.init();
    expect(t.pulls()).toBe(0);

    t.uid.set('uid');
    t.plan.set(true);
    await settle();

    expect(t.sync.autoSync()).toBe(true);
    expect(t.pulls()).toBe(1);
  });

  it('keeps a stored off switch when the plan arrives', async () => {
    const t = await setup({ uid: 'uid', isPro: false });
    await t.db.meta.put({ key: 'autoSync', value: 'off' });
    await t.sync.init();

    t.plan.set(true);
    await settle();

    expect(t.sync.autoSync()).toBe(false);
    expect(t.pulls()).toBe(0);
  });

  // The editor saves 400 ms after the last keystroke, and the flag only moved
  // after that save: closing the tab inside the window left without a warning.
  it('counts typing the editor has not saved yet as unsynced', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await settle();
    expect(t.sync.hasUnsynced()).toBe(false);

    t.sync.setEditPending(true);
    expect(t.sync.hasUnsynced()).toBe(true);

    t.sync.setEditPending(false);
    expect(t.sync.hasUnsynced()).toBe(false);
  });

  // Without sync, typing inside the save debounce, or after a failed save, was
  // lost on close with no warning at all: the warning only asked about the cloud.
  it('warns about unsaved typing when sync is off, but not as unsynced', async () => {
    const t = await setup({ uid: null, isPro: false });
    await t.sync.init();

    t.sync.setEditPending(true);

    expect(t.sync.hasUnsynced()).toBe(false);
    expect(t.sync.hasWorkAtRisk()).toBe(true);

    t.sync.setEditPending(false);
    expect(t.sync.hasWorkAtRisk()).toBe(false);
  });

  it('warns about rows the cloud has not seen', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await settle();

    t.sync.pushSoon();

    expect(t.sync.hasWorkAtRisk()).toBe(true);
  });

  // The save lands and the flag recounts from the database, which takes a read.
  // In between, it said "all synced" about a row that was just written.
  it('flags a write at once, before the recount reads the database', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await settle();

    t.sync.pushSoon();

    expect(t.sync.hasUnsynced()).toBe(true);
  });

  // A cycle that failed offline waited for the next edit or window switch, so
  // a device left open on a stand never caught up when the network returned.
  it('syncs when the connection comes back', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await settle();
    const before = t.pulls();

    window.dispatchEvent(new Event('online'));
    await settle();

    expect(t.pulls()).toBe(before + 1);
  });

  // The flag kept warning about a library nobody could sync any more.
  it('stops warning about unsynced rows after signing out', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await t.db.songs.put(song('a', Date.now() + 1000));
    t.sync.pushSoon();
    await settle();
    expect(t.sync.hasUnsynced()).toBe(true);

    t.uid.set(null);
    await settle();

    expect(t.sync.hasUnsynced()).toBe(false);
  });

  // Rows meant for one account must not go up under another, and must not be
  // marked as synced when they never went up at all.
  it('abandons a cycle when the account changes during it', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await t.db.songs.put(song('a', Date.now() + 1000));

    t.pushed.length = 0;
    t.hold();
    const cycle = t.sync.syncNow();
    await new Promise((r) => setTimeout(r, 0));
    t.uid.set('someone-else');
    t.open();
    await cycle;

    expect(t.pushed).toEqual([]);
    expect(await t.sync.hasUnsyncedRows()).toBe(true);
  });

  // Signing out inside the push debounce left the last edits here: the timer
  // fired after sign-out, found sync inactive, and did nothing.
  it('pushes pending work before signing out', async () => {
    const t = await setup({ uid: 'uid', isPro: true });
    await t.sync.init();
    await t.db.songs.put(song('a', Date.now() + 1000));
    t.sync.pushSoon();

    t.pushed.length = 0;
    await t.sync.beforeSignOut();

    expect(t.pushed.flatMap((p) => p.data.songs.map((s) => s.id))).toEqual([
      'a',
    ]);
  });

  it('does not hold sign-out for a sync that never answers', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'setImmediate'] });
    try {
      const t = await setup({ uid: 'uid', isPro: true });
      t.hold();
      let isDone = false;
      const out = t.sync.beforeSignOut().then(() => (isDone = true));
      await jest.advanceTimersByTimeAsync(3500);
      await out;
      expect(isDone).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});
