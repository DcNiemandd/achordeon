// SupabaseSyncBackend — Epic 10 ▸ automatic paid-tier sync
// Spec: PRD-INFRASTRUCTURE.md §5, ADR-0004 (pull-on-launch, coarse push, per-row LWW).
//
// The relational mirror of the local library. Push upserts the changed rows;
// pull reads rows whose `updated_at` moved past the caller's watermark. RLS
// fences every statement to `auth.uid()`, so this never names an owner — the
// server fills it — and can never touch another account's rows.

import { Injectable, inject } from '@angular/core';
import {
  ACHORDEON_URL,
  SCHEMA_VERSION,
  type SnapshotEnvelope,
} from '@achordeon/shared/domain';
import { SupabaseService } from '../lobby/supabase-client';
import { AuthService } from '../auth/auth-service';
import type { SyncBackend } from './sync-backend';
import {
  profileToUser,
  rowToSong,
  rowToSongbook,
  songToRow,
  songbookEntryRows,
  songbookToRow,
  userToProfilePatch,
  type ProfileRow,
  type SongRow,
  type SongbookRow,
  type SongbookSongRow,
} from './supabase-mapping';

/** What a pull hands back: the envelope, and where the next pull starts. */
export type SupabasePull = SnapshotEnvelope & { cursor: number };

/** Rows per request. At most PostgREST's `max_rows`, which caps it anyway. */
const PAGE = 1000;

/** Ids per `in (...)` filter, which travels in the URL. */
const IN_CHUNK = 100;

/** How far before the cursor a pull starts, in microseconds: commit lag. */
const PULL_OVERLAP_US = 60_000_000;

interface PageResult<R> {
  data: R[] | null;
  error: unknown;
}

/**
 * Every row of a keyset-paged query: ask for a page after the last row seen,
 * until a page comes back empty.
 *
 * Empty, not short: a short page would mean "the end" only if the server's
 * `max_rows` were known to be at least `PAGE`, and it is a setting that can
 * change. Keyset, not offset: a row rewritten while the pages are read moves to
 * the end of the order, and with an offset every row behind it would shift back
 * one and the one at the page boundary would be skipped.
 */
export async function pageAll<R>(
  page: (after: R | null) => PromiseLike<PageResult<R>>,
): Promise<R[]> {
  const rows: R[] = [];
  let after: R | null = null;
  for (;;) {
    const { data, error } = await page(after);
    if (error) throw error;
    if (!data || data.length === 0) return rows;
    rows.push(...data);
    after = data[data.length - 1];
  }
}

/** A library table's page: changed since `since`, after the last row seen, in
 * (synced_at, id) order. */
function afterKey<
  Q extends {
    gt(column: string, value: number): Q;
    or(filter: string): Q;
    order(column: string): Q;
    limit(count: number): Q;
  },
>(
  query: Q,
  since: number,
  after: { synced_at?: number; id: string } | null,
): Q {
  const q = query.order('synced_at').order('id').limit(PAGE);
  if (!after) return q.gt('synced_at', since);
  const at = after.synced_at ?? 0;
  return q.or(`synced_at.gt.${at},and(synced_at.eq.${at},id.gt.${after.id})`);
}

@Injectable({ providedIn: 'root' })
export class SupabaseSyncBackend implements SyncBackend {
  readonly id = 'supabase' as const;

  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);

  /**
   * Everything that reached the server after `cursor` (server microseconds,
   * `synced_at`), with the cursor to ask from next time on the envelope.
   *
   * By arrival, not by edit time: see `20261211010000_sync_pull_by_server_time`.
   * The query starts a little before the cursor (`PULL_OVERLAP_US`), because a
   * row is stamped when its statement runs and becomes visible when it commits,
   * so a slow commit can show up behind a stamp already seen. Rows pulled twice
   * are harmless: the merge keeps a tie as it is.
   *
   * In pages, all of them. PostgREST cuts every response at `max_rows` (1000)
   * without an error, so one `select` silently lost the rest of a big library,
   * and the cursor then moved past it for good.
   */
  async pull(cursor: number): Promise<SupabasePull | null> {
    const client = await this.supabase.client();
    const uid = this.auth.user()?.id;
    if (client === null || !uid) return null;

    const since = cursor > 0 ? cursor - PULL_OVERLAP_US : -1;
    const [songRows, bookRows, profile] = await Promise.all([
      pageAll<SongRow>((after) =>
        afterKey(client.from('songs').select('*'), since, after),
      ),
      pageAll<SongbookRow>((after) =>
        afterKey(client.from('songbooks').select('*'), since, after),
      ),
      client
        .from('profiles')
        .select('*')
        .eq('id', uid)
        .gt('synced_at', since)
        .maybeSingle(),
    ]);
    // A FAILED query is not an empty remote: `pageAll` throws, and so does this.
    // A caught error leaves the cursor where it was and the next sync retries.
    if (profile.error) throw profile.error;

    // A songbook row moves whenever its entries do (they are written together),
    // so the changed books are exactly the ones whose slots to re-read.
    // `songbook_songs` carries no clock of its own.
    const entryRows: SongbookSongRow[] = [];
    const bookIds = bookRows.map((b) => b.id);
    for (let i = 0; i < bookIds.length; i += IN_CHUNK) {
      const ids = bookIds.slice(i, i + IN_CHUNK);
      entryRows.push(
        ...(await pageAll<SongbookSongRow>(async (after) => {
          let q = client
            .from('songbook_songs')
            .select('*')
            .in('songbook_id', ids)
            .order('songbook_id')
            .order('position')
            .limit(PAGE);
          if (after) {
            q = q.or(
              `songbook_id.gt.${after.songbook_id},and(songbook_id.eq.${after.songbook_id},position.gt.${after.position})`,
            );
          }
          return q;
        })),
      );
    }

    const profileRow = profile.data as ProfileRow | null;
    const user = profileRow ? profileToUser(profileRow) : null;
    const stamps = [
      ...songRows.map((r) => r.synced_at ?? 0),
      ...bookRows.map((r) => r.synced_at ?? 0),
      profileRow?.synced_at ?? 0,
    ];

    return {
      app: ACHORDEON_URL,
      schemaVersion: SCHEMA_VERSION,
      deviceId: 'supabase',
      updatedAt: Date.now(),
      data: {
        user: user ? [user] : [],
        songs: songRows.map(rowToSong),
        songbooks: bookRows.map((b) => rowToSongbook(b, entryRows)),
      },
      cursor: Math.max(cursor, ...stamps),
    };
  }

  async push(snapshot: SnapshotEnvelope): Promise<void> {
    const client = await this.supabase.client();
    const uid = this.auth.user()?.id;
    if (client === null || !uid) return;

    const { user, songs, songbooks } = snapshot.data;

    if (songs.length > 0) {
      const { error } = await client.from('songs').upsert(songs.map(songToRow));
      if (error) throw error;
    }

    for (const book of songbooks) {
      const { error } = await client
        .from('songbooks')
        .upsert(songbookToRow(book));
      if (error) throw error;
      // Replace the whole slot list for a changed songbook: entries are ordered
      // and a `song_id` may repeat, so a positional diff is not worth it —
      // clear-and-reinsert is the honest write of "these are its entries now".
      await client.from('songbook_songs').delete().eq('songbook_id', book.id);
      const entryRows = songbookEntryRows(book);
      if (entryRows.length > 0) {
        const { error: e2 } = await client
          .from('songbook_songs')
          .insert(entryRows);
        if (e2) throw e2;
      }
    }

    // The account row: upsert only the columns we own — `plan` is deliberately
    // omitted so a client push can never raise its own tier.
    if (user.length > 0) {
      const { error } = await client
        .from('profiles')
        .upsert({ id: uid, ...userToProfilePatch(user[0]) });
      if (error) throw error;
    }
  }
}
