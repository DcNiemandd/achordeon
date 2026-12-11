// The Song sites contract — plans/import-chord-sheets.md, phase 5 (Q14, Q15,
// Q55, Q56) and ADR-0020 (one merged, ranked list). The handler is driven with
// a fake upstream that serves the recorded fixtures, and a fake limiter, so
// nothing here reaches the network or the db.

import { deepStrictEqual } from 'node:assert';
import { handle, type Deps } from './handler.ts';

const fixture = (name: string) =>
  Deno.readFile(new URL(`./fixtures/${name}`, import.meta.url));

/** Each site as recorded: one search, one song page, nothing else. */
const upstream: typeof fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const at = `${url.hostname}${url.pathname}`;
  if (at === 'plnyzpevnik.cz/api/search') {
    return new Response(await fixture('plnyzpevnik-search-pohoda.json'));
  }
  if (at === 'plnyzpevnik.cz/zpevnik/sam-sebou/pohoda') {
    return new Response(await fixture('plnyzpevnik-song-sam-sebou-pohoda.rsc'));
  }
  if (at === 'www.velkyzpevnik.cz/' && url.searchParams.has('q')) {
    return new Response(await fixture('velkyzpevnik-search-pohoda.json'));
  }
  if (at === 'www.velkyzpevnik.cz/kabat/pohoda') {
    return new Response(await fixture('velkyzpevnik-song-kabat-pohoda.html'));
  }
  return new Response('not found', { status: 404 });
};

function deps(over: Partial<Deps> = {}): Deps {
  return {
    fetch: upstream,
    isRateLimited: () => Promise.resolve(false),
    timeoutMs: 5000,
    ...over,
  };
}

async function post(
  body: unknown,
  over: Partial<Deps> = {},
): Promise<{ status: number; json: unknown }> {
  const response = await handle(
    new Request('http://localhost/song-sites', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    deps(over),
  );
  return { status: response.status, json: await response.json() };
}

interface FindResponse {
  hits: {
    title: string;
    artist: string;
    sources: { site: number; id: string }[];
  }[];
  unavailable: { site: number; reason: string }[];
}

interface SongResponse {
  title: string;
  artist: string;
  versions: {
    site: number;
    label: string;
    text: string;
    format: string;
    url: string;
  }[];
}

Deno.test('sites: a number, a name and a link hint for each site', async () => {
  deepStrictEqual(await post({ action: 'sites' }), {
    status: 200,
    json: [
      { site: 1, name: 'Plný zpěvník', urlHint: 'plnyzpevnik.cz' },
      { site: 2, name: 'Velký zpěvník', urlHint: 'velkyzpevnik.cz' },
    ],
  });
});

Deno.test('find: every site in one list, the same song once', async () => {
  const { status, json } = await post({ action: 'find', q: 'pohoda' });
  deepStrictEqual(status, 200);
  const { hits, unavailable } = json as FindResponse;
  deepStrictEqual(unavailable, []);
  // Samson is on both sites, written two ways: one hit, two sources.
  const samson = hits.filter((h) => /samson/i.test(h.artist));
  deepStrictEqual(samson.length, 1);
  deepStrictEqual(samson[0].sources, [
    { site: 1, id: 'jaroslav-samson-lenk/pohoda' },
    { site: 2, id: 'samson-jaroslav-lenk/pohoda' },
  ]);
  // Exact titles first, the sites taking turns: each one's first song, then
  // each one's second; "Pohoda Vánoc" only after every exact title.
  deepStrictEqual(
    hits.slice(0, 4).map((h) => h.artist),
    ['Sám Sebou', 'Jaroslav Samson Lenk', 'E!E', 'Kabát'],
  );
  const vanoc = hits.findIndex((h) => h.title === 'Pohoda Vánoc');
  deepStrictEqual(
    hits.slice(0, vanoc).every((h) => h.title.toLowerCase() === 'pohoda'),
    true,
  );
});

Deno.test(
  'find: a site that fails is named, the rest still answer',
  async () => {
    const halfDown: typeof fetch = (input, init) =>
      String(input).includes('velkyzpevnik')
        ? Promise.resolve(new Response('down', { status: 503 }))
        : upstream(input, init);
    const { status, json } = await post(
      { action: 'find', q: 'pohoda' },
      { fetch: halfDown },
    );
    deepStrictEqual(status, 200);
    const { hits, unavailable } = json as FindResponse;
    deepStrictEqual(unavailable, [{ site: 2, reason: 'unavailable' }]);
    deepStrictEqual(
      hits.every((h) => h.sources.every((s) => s.site === 1)),
      true,
    );
  },
);

Deno.test('find: a site that takes too long is given up on', async () => {
  // Answers only when told to stop, as a real fetch does on abort.
  const stuck: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      ),
    );
  deepStrictEqual(
    await post(
      { action: 'find', q: 'pohoda' },
      { fetch: stuck, timeoutMs: 10 },
    ),
    {
      status: 200,
      json: {
        hits: [],
        unavailable: [
          { site: 1, reason: 'timeout' },
          { site: 2, reason: 'timeout' },
        ],
      },
    },
  );
});

Deno.test('the old search is gone', async () => {
  deepStrictEqual(await post({ action: 'search', q: 'pohoda' }), {
    status: 400,
    json: { reason: 'bad-action' },
  });
});

Deno.test('song: every source, every version, each with its site', async () => {
  const { status, json } = await post({
    action: 'song',
    sources: [
      { site: 1, id: 'sam-sebou/pohoda' },
      { site: 2, id: 'kabat/pohoda' },
    ],
  });
  deepStrictEqual(status, 200);
  const song = json as SongResponse;
  deepStrictEqual([song.title, song.artist], ['Pohoda', 'Sám Sebou']);
  deepStrictEqual(
    song.versions.map(({ site, label, format, url }) => ({
      site,
      label,
      format,
      url,
    })),
    [
      {
        site: 1,
        label: 'Version 1',
        format: 'chordpro',
        url: 'https://plnyzpevnik.cz/zpevnik/sam-sebou/pohoda',
      },
      {
        site: 1,
        label: 'Version 2',
        format: 'chordpro',
        url: 'https://plnyzpevnik.cz/zpevnik/sam-sebou/pohoda',
      },
      {
        site: 2,
        label: '',
        format: 'chord-sheet',
        url: 'https://www.velkyzpevnik.cz/kabat/pohoda',
      },
    ],
  );
  deepStrictEqual(song.versions[0].text.split('\n')[0], '{start_of_verse: P1}');
  deepStrictEqual(song.versions[2].text.split('\n')[0], 'předehra:');
});

Deno.test('song: a source that fails leaves the others', async () => {
  const { status, json } = await post({
    action: 'song',
    sources: [
      { site: 1, id: 'nobody/nothing' },
      { site: 2, id: 'kabat/pohoda' },
    ],
  });
  deepStrictEqual(status, 200);
  const song = json as SongResponse;
  deepStrictEqual([song.title, song.artist], ['Pohoda', 'Kabát']);
  deepStrictEqual(
    song.versions.map((v) => v.site),
    [2],
  );
});

Deno.test('song: no source has it', async () => {
  deepStrictEqual(
    await post({
      action: 'song',
      sources: [{ site: 2, id: 'nobody/nothing' }],
    }),
    { status: 404, json: { reason: 'not-found' } },
  );
});

Deno.test('song: every source down is the site being down', async () => {
  const broken: typeof fetch = () =>
    Promise.resolve(new Response('down', { status: 503 }));
  deepStrictEqual(
    await post(
      { action: 'song', sources: [{ site: 2, id: 'kabat/pohoda' }] },
      { fetch: broken },
    ),
    { status: 502, json: { reason: 'unavailable' } },
  );
});

Deno.test(
  'song: sources that are not a list of sites are refused',
  async () => {
    for (const sources of [
      [],
      [{ site: 9, id: 'x/y' }],
      [{ site: 1 }],
      'kabat/pohoda',
      Array.from({ length: 9 }, () => ({ site: 2, id: 'kabat/pohoda' })),
    ]) {
      deepStrictEqual(await post({ action: 'song', sources }), {
        status: 400,
        json: { reason: 'bad-song' },
      });
    }
  },
);

Deno.test('song: by a link someone pasted, whichever site it is', async () => {
  for (const [url, site, artist, canonical] of [
    [
      'https://www.plnyzpevnik.cz/zpevnik/sam-sebou/pohoda?ref=x#top',
      1,
      'Sám Sebou',
      'https://plnyzpevnik.cz/zpevnik/sam-sebou/pohoda',
    ],
    [
      'https://velkyzpevnik.cz/kabat/pohoda?chordtype=kytara',
      2,
      'Kabát',
      'https://www.velkyzpevnik.cz/kabat/pohoda',
    ],
  ] as const) {
    const { status, json } = await post({ action: 'song', url });
    deepStrictEqual(status, 200);
    const song = json as SongResponse;
    deepStrictEqual(
      [song.title, song.artist, song.versions[0].site, song.versions[0].url],
      ['Pohoda', artist, site, canonical],
    );
  }
});

Deno.test('song: a link no site can read is turned away', async () => {
  for (const url of [
    'https://example.com/zpevnik/sam-sebou/pohoda',
    'https://plnyzpevnik.cz/interpreti/sam-sebou',
    'not a link',
  ]) {
    deepStrictEqual(await post({ action: 'song', url }), {
      status: 422,
      json: { reason: 'unsupported-url' },
    });
  }
});

Deno.test('a caller over the limit reaches no site', async () => {
  let reached = 0;
  const counting: typeof fetch = (input, init) => {
    reached++;
    return upstream(input, init);
  };
  const over = {
    fetch: counting,
    isRateLimited: () => Promise.resolve(true),
  };
  for (const body of [
    { action: 'find', q: 'pohoda' },
    { action: 'song', sources: [{ site: 1, id: 'sam-sebou/pohoda' }] },
  ]) {
    deepStrictEqual(await post(body, over), {
      status: 429,
      json: { reason: 'rate-limited' },
    });
  }
  deepStrictEqual(reached, 0);
  // Asking which sites there are costs no site anything.
  deepStrictEqual((await post({ action: 'sites' }, over)).status, 200);
});
