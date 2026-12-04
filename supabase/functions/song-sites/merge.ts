// One list out of every site's answer (ADR-0020).
//
// The same song on two sites is one hit with two sources, but only on a strict
// match: a wrong merge shows one song as another's version, which is worse
// than the same song twice. The list is then ranked by how the name and artist
// meet the query, so a site's lyrics matches sink to the bottom instead of
// vanishing.

import type { SearchHit } from './site.ts';

export interface Source {
  readonly site: number;
  readonly id: string;
}

export interface Hit {
  readonly title: string;
  readonly artist: string;
  readonly sources: readonly Source[];
}

/** One site's answer, in the site's own order. */
export interface SiteHits {
  readonly site: number;
  readonly hits: readonly SearchHit[];
}

interface Entry {
  readonly title: string;
  readonly artist: string;
  readonly sources: Source[];
  /** Best place any source held in its own site's list. */
  rank: number;
  /** The site of the source that held that place. */
  site: number;
}

/** Merged, then ranked: tier first, then the sites taking turns. */
export function merge(q: string, answers: readonly SiteHits[]): Hit[] {
  const entries: Entry[] = [];
  const byKey = new Map<string, Entry>();
  for (const { site, hits } of answers) {
    hits.forEach((hit, rank) => {
      const key = songKey(hit);
      const found = key === null ? undefined : byKey.get(key);
      if (found) {
        found.sources.push({ site, id: hit.id });
        if (rank < found.rank) [found.rank, found.site] = [rank, site];
        return;
      }
      const entry: Entry = {
        title: hit.title,
        artist: hit.artist,
        sources: [{ site, id: hit.id }],
        rank,
        site,
      };
      entries.push(entry);
      if (key !== null) byKey.set(key, entry);
    });
  }

  const query = words(q);
  const tiers = new Map(entries.map((e) => [e, tier(query, e)]));
  return entries
    .sort(
      (a, b) =>
        tiers.get(a)! - tiers.get(b)! || a.rank - b.rank || a.site - b.site,
    )
    .map(({ title, artist, sources }) => ({ title, artist, sources }));
}

/**
 * Title as written, artist as a set of words, both without case, diacritics or
 * punctuation: `Žbirka, Miroslav` is `Miroslav Žbirka`. No key without an
 * artist, so two songs that only share a name stay apart.
 */
function songKey(hit: SearchHit): string | null {
  const artist = [...new Set(words(hit.artist))].sort().join(' ');
  if (artist === '') return null;
  return `${words(hit.title).join(' ')}\n${artist}`;
}

/**
 * 0 the title is the query, 1 it starts with it, 2 it holds every word,
 * 3 title and artist together do, 4 neither: the site matched something else,
 * such as the lyrics.
 */
function tier(query: readonly string[], hit: Entry): number {
  const title = words(hit.title).join(' ');
  const phrase = query.join(' ');
  if (title === phrase) return 0;
  if (title.startsWith(phrase)) return 1;
  if (query.every((w) => title.includes(w))) return 2;
  const both = `${title} ${words(hit.artist).join(' ')}`;
  if (query.every((w) => both.includes(w))) return 3;
  return 4;
}

/** Lower case, no diacritics, letters and digits only. */
function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}
