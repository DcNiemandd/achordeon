// velkyzpevnik.cz — a Song site (ADR-0019).
//
// Read through two doors: the typeahead the home page's search box calls (JSON),
// and the song page's HTML, whose `<pre id="chordbox">` is a plain chord sheet:
// chord rows above the words, each chord wrapped in a `<span class="chord">`.
// Stripping the spans leaves the sheet as the site lays it out; the app's
// converter folds the rows into brackets and reads the Czech `Hmi`/`H`.
//
// robots.txt allows search and song pages, and the terms of use say nothing
// against reading them (checked 2026-12-03).

import {
  UpstreamError,
  USER_AGENT,
  type SearchHit,
  type Site,
  type SongPage,
} from './site.ts';

const ORIGIN = 'https://www.velkyzpevnik.cz';

export const velkyzpevnik: Site = {
  name: 'Velký zpěvník',
  urlHint: 'velkyzpevnik.cz',
  format: 'chord-sheet',
  async search(q, fetch) {
    const response = await fetch(
      `${ORIGIN}/?q=${encodeURIComponent(q)}&do=typeaheadSongInterpret`,
      { headers: { 'user-agent': USER_AGENT } },
    );
    if (!response.ok) throw new UpstreamError(response.status);
    return parseSearch(await response.json());
  },
  async song(id, fetch) {
    if (!isSongId(id)) return null;
    const response = await fetch(this.urlOf(id), {
      headers: { 'user-agent': USER_AGENT },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new UpstreamError(response.status);
    return parseSong(await response.text());
  },
  idFromUrl(url) {
    if (!HOSTS.has(url.hostname)) return null;
    const id = url.pathname.replace(/^\/|\/$/g, '');
    return isSongId(id) ? id : null;
  },
  urlOf: (id) => `${ORIGIN}/${id}`,
};

const HOSTS = new Set(['velkyzpevnik.cz', 'www.velkyzpevnik.cz']);

/** Two-segment paths that are the site's own pages, not an artist's song. */
const NOT_ARTISTS = new Set(['stranka', 'tag', 'interpreti', 'admin']);

/** `artist-slug/song-slug`, and nothing that could walk elsewhere on the site. */
function isSongId(id: string): boolean {
  const path = /^([a-z0-9-]+)\/[a-z0-9-]+$/.exec(id);
  return path !== null && !NOT_ARTISTS.has(path[1]);
}

/**
 * The songs among the typeahead results, in the site's order. Artist hits are
 * left out: the contract lists songs, and an artist is a search the user can type.
 */
export function parseSearch(json: unknown): SearchHit[] {
  if (!Array.isArray(json)) return [];
  const hits: SearchHit[] = [];
  for (const r of json as Record<string, unknown>[]) {
    if (r?.type !== 'song') continue;
    const { name, interpret, url } = r;
    if (typeof name !== 'string' || typeof url !== 'string') continue;
    const id = url.replace(/^\//, '');
    if (!isSongId(id)) continue;
    hits.push({
      id,
      title: tidy(name),
      artist: typeof interpret === 'string' ? tidy(interpret) : '',
    });
  }
  return hits;
}

/** The song on a page, or null when the page holds none. */
export function parseSong(html: string): SongPage | null {
  const article = /<article class="song">([\s\S]*?)<\/article>/.exec(html)?.[1];
  if (!article) return null;
  const box = /<pre[^>]*id="chordbox"[^>]*>([\s\S]*?)<\/pre>/.exec(article);
  if (!box) return null;

  const text = decode(box[1].replace(/<[^>]*>/g, ''))
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
  if (text === '') return null;

  const title = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(article)?.[1] ?? '';
  const artist = /<h3[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/.exec(article)?.[1] ?? '';
  return {
    title: tidy(decode(title.replace(/<[^>]*>/g, ''))),
    artist: tidy(decode(artist.replace(/<[^>]*>/g, ''))),
    versions: [{ label: '', text }],
  };
}

/** One line, single spaces: the site's titles carry stray padding. */
function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** HTML character references, as far as a song page uses them. */
function decode(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi,
    (whole, ref: string) => {
      if (ref[0] !== '#') return NAMED[ref.toLowerCase()] ?? whole;
      const code =
        ref[1] === 'x' || ref[1] === 'X'
          ? parseInt(ref.slice(2), 16)
          : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}
