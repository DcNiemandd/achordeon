// SyncService — Epic 10 ▸ orchestration behind the SyncBackend port
// Spec: PRD-INFRASTRUCTURE.md §5, ADR-0004 (aggressive local save + coarse
// boundary push + pull-on-launch/focus + warn-if-unsynced).
//
// The one place that knows *when* to sync and *how* to reconcile. Backends move
// bytes; this holds the watermark, runs the per-row LWW merge (domain), reflects
// a pull back into the stores, and raises the load-bearing "unsynced" flag. Local
// autosave to IndexedDB is never gated on any of this — cloud sync is strictly
// additive, so an unconfigured or signed-out app behaves exactly as before.

import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { Table } from 'dexie';
import {
  migrate,
  mergeSnapshots,
  type BaseRecord,
  type SnapshotData,
  type SnapshotEnvelope,
} from '@achordeon/shared/domain';
import { AuthService } from '../auth/auth-service';
import { BootGate, SchemaTooNewError } from '../persistence/boot-gate';
import { snapshotFromDb, writeSnapshotToDb } from '../persistence/gateway';
import type { RestoreMode } from '../transfer/backup-service';
import {
  ACHORDEON_DB,
  SONG_REPOSITORY,
  SONGBOOK_REPOSITORY,
} from '../stores/repositories';
import { LibraryOwnership } from '../stores/library-ownership';
import { SongStore } from '../stores/song-store';
import { SongbookStore } from '../stores/songbook-store';
import { SettingsStore } from '../stores/settings-store';
import { SupabaseSyncBackend } from './supabase-backend';
import { DriveSyncBackend } from './drive-backend';
import { ROW_CHANNEL, type PulledRows } from './row-channel';

const META_AUTO_SYNC = 'autoSync';
/** Local clock: rows edited after it have not been pushed. */
const META_WATERMARK = 'syncedAt:supabase';
/** Server clock (`synced_at`, µs): where the next pull starts. Kept apart from
 * the watermark, because the two clocks belong to different machines. */
const META_PULL_CURSOR = 'pulledAt:supabase';
/**
 * Pulled rows dated after the watermark, id to `updatedAt`: they came from a
 * device whose clock runs ahead of this one. By time alone they look like local
 * edits until this clock catches up, so they are listed as synced here. A local
 * edit gives the row a new `updatedAt`, and it counts again.
 */
const META_AHEAD = 'aheadOfClock:supabase';

/** How long a boundary push coalesces edits (ADR-0004: coarse, not per-keystroke).
 * A save, a reorder and an app-blur landing together fire one sync, not three. */
const PUSH_DEBOUNCE_MS = 3000;

/** How long sign-out waits for the last push before going ahead anyway. */
const SIGN_OUT_FLUSH_MS = 3000;

export type SyncStatus = 'idle' | 'syncing' | 'error';

/** The signed-in account changed while a cycle ran; the cycle stopped. */
export class AccountChangedError extends Error {
  constructor() {
    super('The signed-in account changed during sync.');
    this.name = 'AccountChangedError';
  }
}

export type { PulledRows } from './row-channel';

@Injectable({ providedIn: 'root' })
export class SyncService {
  private readonly supabaseBackend = inject(SupabaseSyncBackend);
  private readonly driveBackend = inject(DriveSyncBackend);
  private readonly auth = inject(AuthService);
  private readonly db = inject(ACHORDEON_DB);
  private readonly songRepo = inject(SONG_REPOSITORY);
  private readonly songbookRepo = inject(SONGBOOK_REPOSITORY);
  private readonly rowChannel = inject(ROW_CHANNEL);
  private readonly songs = inject(SongStore);
  private readonly songbooks = inject(SongbookStore);
  private readonly settings = inject(SettingsStore);
  private readonly ownership = inject(LibraryOwnership);
  /** Where "this app is older than the data it was handed" is latched (ADR-0007). */
  private readonly boot = inject(BootGate);

  private readonly _status = signal<SyncStatus>('idle');
  private readonly _lastError = signal<unknown>(null);
  /** The switch as the user left it, or null when they never touched it. */
  private readonly _storedToggle = signal<boolean | null>(null);
  private readonly _hasUnsynced = signal(false);
  /** The editor holds typing it has not saved yet (`setEditPending`). */
  private readonly _isEditPending = signal(false);

  readonly status = this._status.asReadonly();
  readonly lastError = this._lastError.asReadonly();
  /** The user's toggle. Being `pro` enables it; it can be switched off without
   * signing out (ADR-0004). */
  //
  // Untouched, it follows the plan, and keeps following it: the plan is often
  // not known at boot (a guest signs in later, or the plan request answers
  // late), and a value read once then left sync off for the whole session.
  readonly autoSync = computed(() => this._storedToggle() ?? this.auth.isPro());
  /** Local changes that have not reached the cloud for a sync-on user — the
   * warn-before-leaving signal (there is no live channel to catch up the other
   * device). Typing the editor has not saved yet counts too: it is not even in
   * the database, so the recount cannot see it. */
  readonly hasUnsynced = computed(
    () => this._hasUnsynced() || (this._isEditPending() && this.isActive()),
  );
  /** Leaving now would lose something: work the cloud has not seen, or typing
   * not even saved on this device yet. The second holds with sync off too, so
   * this, not `hasUnsynced`, is what the leave-page warning asks. */
  readonly hasWorkAtRisk = computed(
    () => this.hasUnsynced() || this._isEditPending(),
  );

  /** Automatic Supabase sync is live right now — signed in, paid, toggle on, and
   * the local library is this account's to sync. A library owned by a different
   * account (or unclaimed by this session) is never pushed — which is what keeps
   * one account's rows from landing on another's `owner` (RLS 42501). */
  readonly isActive = computed(
    () =>
      this.auth.isSignedIn() &&
      this.auth.isPro() &&
      this.autoSync() &&
      this.ownership.isVisible(),
  );

  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  /** The cycle running now (with any reruns it owes), or null. */
  private cycle: Promise<void> | null = null;
  /** Someone asked for a sync while `cycle` ran: run one more. */
  private isRerunAsked = false;
  private readonly pullListeners = new Set<(rows: PulledRows) => void>();
  /** `isActive` as last acted on; null until `init` has run. */
  private wasActive: boolean | null = null;

  constructor() {
    // Sync becoming possible or impossible mid-session is a boundary too:
    // signing in (no reload with a password), the plan arriving, a claim, or
    // signing out. On the way in, sync at once rather than at the next focus or
    // write. On the way out, recount, so the leave-page warning stops
    // describing a library nobody here can sync any more.
    effect(() => {
      const active = this.isActive();
      untracked(() => {
        if (this.wasActive === null || active === this.wasActive) return;
        this.wasActive = active;
        if (active) void this.syncNow();
        else void this.recomputeUnsynced().catch(() => undefined);
      });
    });
  }

  /**
   * Hear about the rows a pull or another tab wrote. A screen holding its own copy of a record
   * (the open song, the open songbook) re-reads it from here: the stores refresh
   * on their own, but a copy that is not re-read is written back whole on the
   * next edit, with a fresh timestamp, over what the other device did.
   * Returns an unsubscribe.
   */
  onPulled(listener: (rows: PulledRows) => void): () => void {
    this.pullListeners.add(listener);
    return () => this.pullListeners.delete(listener);
  }
  private started = false;

  /**
   * Load the toggle, wire the handoff moments (pull on focus, flush on blur), and
   * do a first pull. Called once at boot, after `AuthService.init`.
   */
  async init(): Promise<void> {
    if (this.started) return;
    this.started = true;

    const stored = await this.db.meta.get(META_AUTO_SYNC);
    // Default follows the tier: a fresh paid user gets automatic sync without
    // having to find the switch; free stays off (nothing to sync to).
    this._storedToggle.set(stored ? stored.value === 'on' : null);
    this.wasActive = this.isActive();

    await this.recomputeUnsynced();

    // A changed global default is a synced row like a saved song, so it is a push
    // boundary like a saved song (ADR-0004). Without this a preference reached the
    // cloud only when some *other* edit happened to trigger a cycle — and the
    // "unsynced" flag stayed stale in the meantime, since nothing recounted.
    this.settings.onSaved(() => this.pushSoon());

    // A song/songbook write schedules a push, the same as a changed default. The
    // repository is the one choke point every edit AND every import passes, so
    // nothing that writes has to remember to ask: the library list did not, and a
    // star or a rename made there sat unsynced — with the leave-the-page warning
    // up — until the window happened to blur. The push is still coarse (ADR-0004):
    // `pushSoon` debounces, so a burst of writes is one cycle, not one per row.
    // It recounts "unsynced" at once too, so the flag never lies in the meantime.
    // Sync's own writes go to the database directly, not through the repository,
    // so a pull can never schedule a push of itself.
    this.songRepo.onSaved((ids) => {
      this.rowChannel?.post({ songs: [...ids], songbooks: [] });
      this.pushSoon();
    });
    this.songbookRepo.onSaved((ids) => {
      this.rowChannel?.post({ songs: [], songbooks: [...ids] });
      this.pushSoon();
    });
    // Another tab wrote these rows in the shared database. Take them in like a
    // pull, so an open editor there builds on them instead of saving over them.
    // Not posted on: that tab already told everyone.
    this.rowChannel?.listen((rows) => void this.takeFromOtherTab(rows));

    if (typeof window !== 'undefined') {
      // The handoff moment: the other device opening is when a pull matters.
      window.addEventListener('focus', () => void this.syncNow());
      // Leaving is the last chance to get local work to the cloud.
      window.addEventListener('blur', () => void this.flush());
      // Back online: a cycle that failed offline would otherwise wait for the
      // next edit or window switch.
      window.addEventListener('online', () => void this.syncNow());
    }

    await this.syncNow();
  }

  /** A meaningful boundary reached (editor save/close, reorder commit) — schedule
   * a coalesced push. Cheap to call often; it debounces. */
  pushSoon(): void {
    // A write just happened, so it is unsynced now. The recount reads the
    // database, and until it answers the flag would say otherwise.
    if (this.isActive()) this._hasUnsynced.set(true);
    void this.recomputeUnsynced().catch(() => undefined);
    if (this.pushTimer !== null) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => void this.syncNow(), PUSH_DEBOUNCE_MS);
  }

  /**
   * The editor has typing it has not saved yet, or has just saved it.
   *
   * It saves 400 ms after the last keystroke, and only a saved row can be
   * counted. Without this, closing the tab inside that window left with no
   * warning, though the typing had reached neither the database nor the cloud.
   * Cleared only after the save, whose write sets the flag in `pushSoon`.
   */
  setEditPending(isPending: boolean): void {
    this._isEditPending.set(isPending);
  }

  /** Push immediately, cancelling any pending debounce (app blur/close). */
  async flush(): Promise<void> {
    if (this.pushTimer !== null) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    await this.syncNow();
  }

  /**
   * Get pending work up before the account goes away: called by sign-out.
   *
   * Without it, an edit inside the push debounce stayed here, because the timer
   * fired after sign-out, found sync inactive and did nothing. Bounded, because
   * signing out must not wait on a network that does not answer: the work is
   * still safe locally either way, and goes up the next time this account
   * signs in here.
   */
  async beforeSignOut(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const giveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SIGN_OUT_FLUSH_MS);
    });
    try {
      await Promise.race([this.flush(), giveUp]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One full automatic-sync cycle: pull remote changes and merge them in, then
   * push local changes out. No-op unless sync is active.
   *
   * Serialised, and **a call during a running cycle runs once more after it**,
   * rather than being dropped. The running cycle read the library at some point
   * in the past, so it does not cover "now": a flush on leaving the window, or
   * the debounced push of an edit made mid-cycle, would otherwise wait for the
   * next focus, blur or write. Any number of calls in the meantime make one more
   * cycle, and every caller's promise settles when that one is done.
   */
  syncNow(): Promise<void> {
    if (!this.isActive()) return Promise.resolve();
    if (this.cycle) {
      this.isRerunAsked = true;
      return this.cycle;
    }
    this.cycle = this.runCycles().finally(() => (this.cycle = null));
    return this.cycle;
  }

  private async runCycles(): Promise<void> {
    do {
      this.isRerunAsked = false;
      await this.runCycle();
    } while (this.isRerunAsked && this.isActive());
  }

  private async runCycle(): Promise<void> {
    this._status.set('syncing');
    this._lastError.set(null);
    try {
      const runStart = Date.now();
      const watermark = await this.readWatermark();
      // The account this cycle works for. A sign-out or a switch while it waits
      // on the network ends it before anything is pushed or marked synced:
      // pushing would put this library on the other account (RLS fills `owner`
      // from whoever is signed in), and marking would call rows synced that
      // never went up.
      const uid = this.auth.user()?.id;
      const sameAccount = () => {
        if (this.auth.user()?.id !== uid) throw new AccountChangedError();
      };

      const pulled = await this.supabaseBackend.pull(await this.readCursor());
      const remote = this.ingest(pulled);
      let won: SnapshotData | null = null;
      if (remote !== null) {
        won = await this.applyRemote(remote.data);
        await this.reflectInStores(won);
      }

      // Read AFTER the pull is applied, not before it went out: what goes up is
      // what this device holds now, edits made during the pull included, and a
      // row the remote just beat is the remote's copy, which it already has.
      // Pushing the pre-pull read sent the stale local version over the newer
      // one in the cloud, and brought back songs another device had deleted.
      sameAccount();
      const local = await snapshotFromDb(this.db);
      const ahead = await this.readAhead();
      const changed = withoutRemote(
        withoutAhead(changedSince(local.data, watermark), ahead),
        remote?.data,
      );
      if (hasRows(changed)) {
        await this.supabaseBackend.push({ ...local, data: changed });
      }

      sameAccount();
      await this.writeAhead(nextAhead(ahead, won, runStart));
      await this.writeWatermark(runStart);
      if (typeof pulled?.cursor === 'number') {
        await this.writeCursor(pulled.cursor);
      }
      this._status.set('idle');
      await this.recomputeUnsynced();
    } catch (e) {
      this._status.set('error');
      this._lastError.set(e);
      // Nothing landed, so "unsynced" is whatever the rows say — not whatever the
      // last cycle that *did* land left behind. Turning sync on and having the
      // very first cycle fail is the case: the watermark was reset to 0, so every
      // row is unsynced, and without this the flag would still read false.
      try {
        await this.recomputeUnsynced();
      } catch {
        // The local database is unreadable too; leave the flag where it was.
      }
    }
  }

  // --- Manual Drive (all users, two buttons) --------------------------------

  /**
   * "Upload to Drive": write the whole library, non-destructively. The existing
   * Drive copy is pulled and merged into the local snapshot first (per-row LWW,
   * the same rule the auto/download paths use), so an upload can never drop rows
   * that live only in the Drive backup — another device's edits we never pulled.
   * The uploaded file is always a superset, so `force` is moot on the happy path;
   * it stays wired for the conflict UI. A missing token throws through as before.
   */
  async driveUpload(opts: { force?: boolean } = {}): Promise<void> {
    const local = await this.driveBackend.snapshot();
    const remote = this.ingest(await this.driveBackend.pull());
    const data =
      remote === null ? local.data : mergeSnapshots(local.data, remote.data);
    await this.driveBackend.upload({ ...local, data }, opts);
  }

  /**
   * "Download from Drive": pull the whole file and put it in, the way the caller
   * says. Returns false if there is no file yet.
   *
   * The Drive copy is a **backup**, so it answers the same two questions a backup
   * file does and the UI asks them the same way — one act, two places to keep it
   * (a file you hold, or your Drive), not two features.
   *
   * - `merge` — per-row LWW against what is here, the rule every other boundary
   *   reconciles by. The `user` row is put back afterwards: it is a singleton
   *   carrying the username, the tier and the global render defaults, and a
   *   download that quietly re-based every song on another machine's defaults is
   *   the surprise the choice exists to prevent. Import and the file restore
   *   leave it alone for the same reason.
   * - `replace` — the library goes back exactly as Drive has it, settings
   *   included. `writeSnapshotToDb` clears first, which is what makes this a
   *   restore rather than a merge that happens to favour the remote.
   *
   * **Auto-sync is deliberately untouched by this.** It reconciles one account
   * with itself continuously, where the settings genuinely are the account's and
   * travelling is the point (ADR-0004). A person clicking Download is doing
   * something else, and only they know which.
   */
  async driveDownload(mode: RestoreMode = 'merge'): Promise<boolean> {
    const remote = this.ingest(await this.driveBackend.pull());
    if (remote === null) return false;

    if (mode === 'replace') {
      await writeSnapshotToDb(this.db, remote);
      await this.reflectInStores(remote.data);
      await this.recomputeUnsynced();
      return true;
    }

    // The account row stays this device's: see above.
    const won = await this.applyRemote({ ...remote.data, user: [] });
    await this.reflectInStores(won);
    await this.recomputeUnsynced();
    return true;
  }

  // --- Device takeover ------------------------------------------------------

  /**
   * "This device is mine now." Replace a library owned by another account with the
   * signed-in one's: drop this device's local rows, claim the device, then pull the
   * account's own library down fresh.
   *
   * Only the local copy is cleared — the other account's data is untouched in the
   * cloud, and signing back in as them on a device that still owns their library
   * brings it back. The watermark is reset to 0 so the pull is a full one (every
   * remote row, not "since some past sync"), the mirror image of turning sync on.
   */
  /**
   * Whether this device's local library holds rows that never reached the cloud —
   * asked of the database directly, NOT of `hasUnsynced`, because that flag is
   * gated on sync being active and a foreign library's sync is deliberately off.
   * The takeover confirm reads it to warn that adopting discards the *other*
   * account's unsynced work, which the clear-and-pull cannot get back.
   */
  async hasUnsyncedRows(): Promise<boolean> {
    return hasRows(await this.unsyncedRows());
  }

  async adoptDevice(): Promise<void> {
    const uid = this.auth.user()?.id;
    if (!uid) return;
    await this.db.transaction(
      'rw',
      this.db.user,
      this.db.songs,
      this.db.songbooks,
      async () => {
        await Promise.all([
          this.db.user.clear(),
          this.db.songs.clear(),
          this.db.songbooks.clear(),
        ]);
      },
    );
    await this.ownership.claimFor(uid);
    await this.resetMarks();
    await Promise.all([this.songs.refresh(), this.songbooks.refresh()]);
    await this.syncNow();
  }

  // --- Toggle ---------------------------------------------------------------

  async setAutoSync(on: boolean): Promise<void> {
    this._storedToggle.set(on);
    await this.db.meta.put({ key: META_AUTO_SYNC, value: on ? 'on' : 'off' });
    if (on) {
      // Turning sync ON means "get my whole library up there now", not "sync
      // what changed since some past watermark". Reset the watermark to 0 so the
      // cycle pushes EVERY local row (and pulls every remote one) — a full
      // two-way fuse. Without this, a stale watermark from an earlier cycle
      // leaves the existing library behind and only new edits ever upload.
      await this.resetMarks();
      await this.syncNow();
    } else {
      await this.recomputeUnsynced();
    }
  }

  // --- internals ------------------------------------------------------------

  /**
   * The ADR-0007 gateway on the two cloud paths: **every** inbound envelope is
   * migrated before a single row of it is read, and one written by a newer
   * breaking build is refused rather than guessed at.
   *
   * A refusal latches `BootGate` (which raises the blocking update prompt) and
   * throws, so the caller cannot accidentally carry on with the un-migrated
   * snapshot. Merging is per-row LWW, which would have happily fused rows of a
   * shape this build does not understand — silent loss, the exact failure ADR-0007
   * exists to prevent.
   *
   * The Supabase path assembles its envelope from typed columns and stamps it at
   * the current version, so it cannot refuse today; it goes through here anyway,
   * because the day that stops being true is the day this is needed.
   */
  private ingest(remote: SnapshotEnvelope | null): SnapshotEnvelope | null {
    if (remote === null) return null;
    const { snapshot, status } = migrate(remote);
    if (status === 'refuse') {
      this.boot.refuseIngest();
      throw new SchemaTooNewError();
    }
    return snapshot;
  }

  /**
   * Write the remote rows that win (per-row LWW) and return them.
   *
   * **Only remote rows, and only against what the database holds now.** The
   * cycle reads the library before it goes to the network, and the user keeps
   * working while it waits: a star, a rename, the editor's autosave. Writing the
   * merge of that early read back over the tables put the old copy over each of
   * those, with its old `updatedAt`, so the edit was gone and never counted as
   * unsynced either. Here the comparison happens inside one read-write
   * transaction, against the rows as they are, so a local write either landed
   * before it (and wins if newer) or waits for it (and lands after).
   */
  private async applyRemote(remote: SnapshotData): Promise<SnapshotData> {
    return this.db.transaction(
      'rw',
      this.db.user,
      this.db.songs,
      this.db.songbooks,
      async () => {
        const [user, songs, songbooks] = await Promise.all([
          newerThanStored(this.db.user, remote.user),
          newerThanStored(this.db.songs, remote.songs),
          newerThanStored(this.db.songbooks, remote.songbooks),
        ]);
        await Promise.all([
          this.db.user.bulkPut(user),
          this.db.songs.bulkPut(songs),
          this.db.songbooks.bulkPut(songbooks),
        ]);
        return { user, songs, songbooks };
      },
    );
  }

  /** Reflect the rows a pull wrote into the running stores so the UI updates
   * without a reload — the windowed lists re-query, settings re-hydrate when the
   * account row is among them. */
  private async reflectInStores(data: SnapshotData): Promise<void> {
    await Promise.all([this.songs.refresh(), this.songbooks.refresh()]);
    if (data.songs.length > 0 || data.songbooks.length > 0) {
      const rows: PulledRows = {
        songs: data.songs.map((s) => s.id),
        songbooks: data.songbooks.map((b) => b.id),
      };
      for (const listener of this.pullListeners) listener(rows);
      // The pull wrote the database past the repository, so the other tabs
      // would not hear of it from there.
      this.rowChannel?.post(rows);
    }
    const user = data.user.find((u) => u.deletedAt === null);
    if (user) {
      // The All songs order rides along: it lives on the same account row and is
      // the one preference whose whole point is that the other device agrees. A
      // row that predates the field leaves it undefined, and `hydrate` skips what
      // it is not given rather than resetting it to the default.
      this.settings.hydrate({
        global: user.settings,
        allSongsOrder: user.allSongsOrder,
      });
    }
  }

  private async takeFromOtherTab(rows: PulledRows): Promise<void> {
    await Promise.all([this.songs.refresh(), this.songbooks.refresh()]);
    for (const listener of this.pullListeners) listener(rows);
    await this.recomputeUnsynced().catch(() => undefined);
  }

  private async recomputeUnsynced(): Promise<void> {
    if (!this.isActive()) {
      this._hasUnsynced.set(false);
      return;
    }
    this._hasUnsynced.set(hasRows(await this.unsyncedRows()));
  }

  /** The local rows the cloud does not have yet, as far as this device knows. */
  private async unsyncedRows(): Promise<SnapshotData> {
    const watermark = await this.readWatermark();
    const local = await snapshotFromDb(this.db);
    return withoutAhead(
      changedSince(local.data, watermark),
      await this.readAhead(),
    );
  }

  private async readAhead(): Promise<Record<string, number>> {
    const row = await this.db.meta.get(META_AHEAD);
    try {
      return row ? (JSON.parse(row.value) as Record<string, number>) : {};
    } catch {
      return {};
    }
  }

  private async writeAhead(ahead: Record<string, number>): Promise<void> {
    await this.db.meta.put({ key: META_AHEAD, value: JSON.stringify(ahead) });
  }

  private async readWatermark(): Promise<number> {
    const row = await this.db.meta.get(META_WATERMARK);
    return row ? Number(row.value) : 0;
  }

  private async writeWatermark(at: number): Promise<void> {
    await this.db.meta.put({ key: META_WATERMARK, value: String(at) });
  }

  private async readCursor(): Promise<number> {
    const row = await this.db.meta.get(META_PULL_CURSOR);
    return row ? Number(row.value) : 0;
  }

  private async writeCursor(at: number): Promise<void> {
    await this.db.meta.put({ key: META_PULL_CURSOR, value: String(at) });
  }

  /** Push every local row and pull every remote one on the next cycle. */
  private async resetMarks(): Promise<void> {
    await this.writeWatermark(0);
    await this.writeCursor(0);
    await this.writeAhead({});
  }
}

/** The rows of `remote` that beat the stored copy: missing locally, or newer.
 * Ties keep the stored row, as `mergeRecords` does. */
async function newerThanStored<T extends BaseRecord>(
  table: Table<T, string>,
  remote: readonly T[],
): Promise<T[]> {
  if (remote.length === 0) return [];
  const stored = await table.bulkGet(remote.map((r) => r.id));
  return remote.filter((row, i) => {
    const mine = stored[i];
    return mine === undefined || row.updatedAt > mine.updatedAt;
  });
}

/** The rows in a snapshot whose local edit is newer than the watermark — the set
 * a push sends and the set the unsynced warning counts. */
export function changedSince(data: SnapshotData, since: number): SnapshotData {
  return {
    user: data.user.filter((r) => r.updatedAt > since),
    songs: data.songs.filter((r) => r.updatedAt > since),
    songbooks: data.songbooks.filter((r) => r.updatedAt > since),
  };
}

/** Drop the rows listed as pulled ahead of this clock, at the listed version. */
function withoutAhead(
  changed: SnapshotData,
  ahead: Record<string, number>,
): SnapshotData {
  const keep = <T extends BaseRecord>(rows: T[]) =>
    rows.filter((r) => ahead[r.id] !== r.updatedAt);
  return {
    user: keep(changed.user),
    songs: keep(changed.songs),
    songbooks: keep(changed.songbooks),
  };
}

/**
 * The ahead list after a cycle that marks `watermark`: the rows it pulled that
 * are still dated after it, plus earlier ones still ahead. A row the clock has
 * passed is left to the watermark.
 */
function nextAhead(
  ahead: Record<string, number>,
  won: SnapshotData | null,
  watermark: number,
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [id, at] of Object.entries(ahead)) {
    if (at > watermark) next[id] = at;
  }
  const rows = won ? [...won.user, ...won.songs, ...won.songbooks] : [];
  for (const row of rows) {
    if (row.updatedAt > watermark) next[row.id] = row.updatedAt;
  }
  return next;
}

/** Drop the rows the pull already carried at the same or a newer version: the
 * cloud holds them, so sending them back is at best a wasted write. */
function withoutRemote(
  changed: SnapshotData,
  remote: SnapshotData | undefined,
): SnapshotData {
  if (!remote) return changed;
  const keep = <T extends BaseRecord>(rows: T[], theirs: readonly T[]): T[] => {
    const at = new Map(theirs.map((r) => [r.id, r.updatedAt]));
    return rows.filter((r) => !(r.updatedAt <= (at.get(r.id) ?? -Infinity)));
  };
  return {
    user: keep(changed.user, remote.user),
    songs: keep(changed.songs, remote.songs),
    songbooks: keep(changed.songbooks, remote.songbooks),
  };
}

function hasRows(data: SnapshotData): boolean {
  return (
    data.user.length > 0 || data.songs.length > 0 || data.songbooks.length > 0
  );
}
