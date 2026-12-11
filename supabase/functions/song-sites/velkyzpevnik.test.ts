// The velkyzpevnik adapter's parsing (ADR-0019).
//
// Against responses recorded once from the real site (fixtures/), so a test run
// never reaches it. When the site changes its markup these are the tests that
// say so: re-record the fixture and see what broke.

import { deepStrictEqual, ok } from 'node:assert';
import { parseSearch, parseSong, velkyzpevnik } from './velkyzpevnik.ts';

const fixture = async (name: string) =>
  new TextDecoder().decode(
    await Deno.readFile(new URL(`./fixtures/${name}`, import.meta.url)),
  );

Deno.test('a search keeps the songs, in the site’s order', async () => {
  const hits = parseSearch(
    JSON.parse(await fixture('velkyzpevnik-search-pohoda.json')),
  );
  deepStrictEqual(hits.slice(0, 2), [
    {
      id: 'samson-jaroslav-lenk/pohoda',
      title: 'Pohoda',
      artist: 'Samson, Jaroslav Lenk',
    },
    { id: 'kabat/pohoda', title: 'Pohoda', artist: 'Kabát' },
  ]);
  // The artist hit for "Pohoda" is not a song.
  deepStrictEqual(
    hits.some((hit) => hit.id === 'pohoda'),
    false,
  );
});

Deno.test(
  'a song page gives its title, artist and the bare sheet',
  async () => {
    const song = parseSong(
      await fixture('velkyzpevnik-song-kabat-pohoda.html'),
    );
    ok(song);
    deepStrictEqual(song.title, 'Pohoda');
    deepStrictEqual(song.artist, 'Kabát');
    deepStrictEqual(song.versions.length, 1);
    const lines = song.versions[0].text.split('\n');
    deepStrictEqual(lines[0], 'předehra:');
    // Chord spans are gone, the columns they stood in are kept.
    deepStrictEqual(lines.slice(6, 8), [
      'F#mi                  C#mi',
      'Vezmu tě má milá milá rovnou k nám.',
    ]);
    deepStrictEqual(song.versions[0].text.includes('<'), false);
  },
);

Deno.test('a page with no song gives none', () => {
  deepStrictEqual(
    parseSong('<html><body>Stránka nenalezena</body></html>'),
    null,
  );
});

Deno.test('a link is a song only when it names an artist and a song', () => {
  const id = (raw: string) => velkyzpevnik.idFromUrl(new URL(raw));
  deepStrictEqual(
    id('https://www.velkyzpevnik.cz/jamaron/osudova-balada'),
    'jamaron/osudova-balada',
  );
  deepStrictEqual(
    id('https://velkyzpevnik.cz/kabat/pohoda/?chordtype=kytara'),
    'kabat/pohoda',
  );
  for (const raw of [
    'https://www.velkyzpevnik.cz/kabat',
    'https://www.velkyzpevnik.cz/tag/country',
    'https://www.velkyzpevnik.cz/stranka/kontakt',
    'https://example.com/kabat/pohoda',
  ]) {
    deepStrictEqual(id(raw), null, raw);
  }
});
