// Merging and ranking the sites' answers into one list (ADR-0020).

import { deepStrictEqual } from 'node:assert';
import { merge } from './merge.ts';

const hit = (id: string, title: string, artist: string) => ({
  id,
  title,
  artist,
});

Deno.test('the same song on two sites is one hit with both sources', () => {
  const hits = merge('pohoda', [
    { site: 1, hits: [hit('a', 'Pohoda', 'Jaroslav Samson Lenk')] },
    { site: 2, hits: [hit('b', 'POHODA', 'Samson, Jaroslav Lenk')] },
  ]);
  deepStrictEqual(hits, [
    {
      title: 'Pohoda',
      artist: 'Jaroslav Samson Lenk',
      sources: [
        { site: 1, id: 'a' },
        { site: 2, id: 'b' },
      ],
    },
  ]);
});

Deno.test('a merge is strict: near names stay apart', () => {
  const hits = merge('pohoda', [
    { site: 1, hits: [hit('a', 'Bože to je pohoda', 'Jiri Bures Music')] },
    { site: 2, hits: [hit('b', 'bože to je pohoda', 'Jiří Bureš')] },
  ]);
  deepStrictEqual(hits.length, 2);
});

Deno.test('diacritics, case and punctuation do not keep a song apart', () => {
  const hits = merge('x', [
    { site: 1, hits: [hit('a', 'Nám stačí pohoda', 'Žbirka Miroslav')] },
    { site: 2, hits: [hit('b', 'Nam staci  pohoda!', 'zbirka, miroslav')] },
  ]);
  deepStrictEqual(hits.length, 1);
});

Deno.test('songs with no artist are never merged on the title alone', () => {
  const hits = merge('pohoda', [
    { site: 1, hits: [hit('a', 'Pohoda', '')] },
    { site: 2, hits: [hit('b', 'Pohoda', '')] },
  ]);
  deepStrictEqual(hits.length, 2);
});

Deno.test('ranked by how the name and artist meet the query', () => {
  const titles = merge('osudová', [
    {
      site: 1,
      hits: [
        hit('1', 'Vybledli hviezdy', 'Otlaky'), // a lyrics match
        hit('2', 'Feme fatale (Osudová žena)', 'Sup'),
        hit('3', 'Osudová balada', 'Jamaron'),
      ],
    },
    {
      site: 2,
      hits: [
        hit('4', 'Song', 'Osudová kapela'),
        hit('5', 'Osudová', 'Traktor'),
      ],
    },
  ]).map((h) => h.title);
  deepStrictEqual(titles, [
    'Osudová', // the title is the query
    'Osudová balada', // starts with it
    'Feme fatale (Osudová žena)', // holds every word
    'Song', // only the artist does
    'Vybledli hviezdy', // neither: the site found it in the lyrics
  ]);
});

Deno.test('a query naming song and artist reaches the artist tier', () => {
  const titles = merge('pohoda kabát', [
    {
      site: 1,
      hits: [hit('1', 'Bez názvu', 'Nikdo'), hit('2', 'Pohoda', 'Kabát')],
    },
  ]).map((h) => h.title);
  deepStrictEqual(titles, ['Pohoda', 'Bez názvu']);
});

Deno.test('within a tier the sites take turns, each in its own order', () => {
  const ids = merge('pohoda', [
    { site: 1, hits: [hit('a1', 'Pohoda', 'A'), hit('a2', 'Pohoda', 'B')] },
    { site: 2, hits: [hit('b1', 'Pohoda', 'C'), hit('b2', 'Pohoda', 'D')] },
  ]).map((h) => h.sources[0].id);
  deepStrictEqual(ids, ['a1', 'b1', 'a2', 'b2']);
});
