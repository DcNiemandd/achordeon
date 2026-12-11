import { TestBed } from '@angular/core/testing';
import {
  ACHORDEON_URL,
  SCHEMA_VERSION,
  type Songbook,
} from '@achordeon/shared/domain';
import { AuthService } from '../auth/auth-service';
import { SupabaseService } from '../lobby/supabase-client';
import { pageAll, SupabaseSyncBackend } from './supabase-backend';
import { songbookToRow } from './supabase-mapping';

describe('pageAll', () => {
  // The server cuts every response at max_rows without saying so. A pull that
  // took one response as the whole answer lost the rest of a big library.
  it('reads past a server that caps each response', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: i }));
    const cap = 3;
    const seen = await pageAll<{ id: number }>(async (after) => {
      const from = after ? after.id + 1 : 0;
      return { data: rows.slice(from, from + cap), error: null };
    });
    expect(seen.map((r) => r.id)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('throws a failed page rather than returning what it has', async () => {
    const failure = new Error('offline');
    await expect(
      pageAll(async () => ({ data: null, error: failure })),
    ).rejects.toBe(failure);
  });
});

describe('SupabaseSyncBackend.push', () => {
  // Three requests (row, delete entries, insert entries) left the book empty in
  // the cloud between the second and the third, or for good if the connection
  // dropped there. One call is one transaction.
  it('writes a songbook and its entries in one call', async () => {
    const calls: string[] = [];
    const rpc = jest.fn(async (name: string) => {
      calls.push(`rpc ${name}`);
      return { error: null };
    });
    const client = {
      rpc,
      from: (table: string) => {
        calls.push(`from ${table}`);
        const chain = {
          upsert: async () => ({ error: null }),
          insert: async () => ({ error: null }),
          delete: () => ({ eq: async () => ({ error: null }) }),
        };
        return chain;
      },
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: async () => client } },
        { provide: AuthService, useValue: { user: () => ({ id: 'uid' }) } },
      ],
    });
    const backend = TestBed.inject(SupabaseSyncBackend);
    const book: Songbook = {
      id: 'book-1',
      name: 'Book',
      title: '',
      subtitle: '',
      author: '',
      settings: {},
      entries: ['s1', 's2', 's1'],
      createdAt: 1,
      updatedAt: 2,
      deletedAt: null,
    };

    await backend.push({
      app: ACHORDEON_URL,
      schemaVersion: SCHEMA_VERSION,
      deviceId: 'd',
      updatedAt: 2,
      data: { user: [], songs: [], songbooks: [book] },
    });

    expect(calls).toEqual(['rpc push_songbook']);
    expect(rpc).toHaveBeenCalledWith('push_songbook', {
      book: songbookToRow(book),
      entries: ['s1', 's2', 's1'],
    });
  });
});
