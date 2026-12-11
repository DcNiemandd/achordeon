import { pageAll } from './supabase-backend';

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
