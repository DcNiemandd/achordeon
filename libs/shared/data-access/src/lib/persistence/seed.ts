// The starter library — Epic 4 follow-up
// Spec: PRD-INFRASTRUCTURE.md §2 (this, the guide song and the gateway are the only
// writers of IndexedDB). Seed rows are ordinary songs the moment they land, and sync
// like any other. Their ids and dates are fixed, so every device seeds the same rows.
//
// This is what a first-time user's library holds *besides* the localized guide song:
// several songs, a songbook and a favourite, so that every module opens on content
// instead of on its own empty state.
//
// It builds rows and hands them back — no database, no emptiness check. Whether a
// library wants this content is a question about the library, and `guide-song.ts`
// is the one place that asks it, so the guide song and the whole starter set land
// in a single transaction behind a single guard.

import type { Song, Songbook, SongSettings } from '@achordeon/shared/domain';

/**
 * A curated starter library, as source text.
 *
 * Public-domain and traditional material only, kept to a verse or two — enough to
 * exercise the list, search, sort, favourites, songbooks, and every render path
 * (titles, labels, chord-over-character, a chord-only "bridge" block, a second
 * column) without reproducing a copyrighted song. `cache` is authored to match
 * the `*`/`**` lines rather than parsed: the seeder stays free of the ChordTheory
 * port, and the first render/edit re-derives it anyway (PRD-DOMAIN-MODEL §Song).
 */
interface SeedSong {
  name: string;
  title: string;
  subtitle: string;
  content: string;
  favorite?: boolean;
  settings?: SongSettings;
}

const SEED_SONGS: readonly SeedSong[] = [
  {
    name: 'Amazing Grace',
    title: 'Amazing Grace',
    subtitle: 'John Newton, 1779',
    favorite: true,
    content: `* Amazing Grace
** John Newton, 1779

Verse: A[G]mazing [G7]grace, how [C]sweet the [G]sound
that [G]saved a [Em]wretch like [D]me.
I [G]once was [G7]lost, but [C]now am [G]found,
was [Em]blind, but [D7]now I [G]see.
`,
  },
  {
    name: 'Scarborough Fair',
    title: 'Scarborough Fair',
    subtitle: 'Traditional',
    content: `* Scarborough Fair
** Traditional

Verse: [Am]Are you going to [C]Scarborough [G]Fair?
[Am]Parsley, [C]sage, rose[G]mary and [Am]thyme.
Re[Am]member me to [G]one who lives [Am]there,
for [Am]once she [G]was a true love of [Am]mine.
`,
  },
  {
    name: 'House of the Rising Sun',
    title: 'The House of the Rising Sun',
    subtitle: 'Traditional',
    content: `* The House of the Rising Sun
** Traditional

Verse: There [Am]is a [C]house in [D]New Or[F]leans,
they [Am]call the [C]Rising [E]Sun.
And it's [Am]been the [C]ruin of [D]many a poor [F]boy,
and [Am]God, I [E]know I'm [Am]one.
`,
  },
  {
    name: 'Swing Low',
    title: 'Swing Low, Sweet Chariot',
    subtitle: 'Spiritual',
    settings: { titleFont: 'serif' },
    content: `* Swing Low, Sweet Chariot
** Spiritual

Chorus: Swing [G]low, sweet [C]chari[G]ot,
coming for to carry me [D]home.
Swing [G]low, sweet [C]chari[G]ot,
coming for to [D]carry me [G]home.
`,
  },
  {
    name: 'Feature Tour',
    title: 'Feature Tour',
    subtitle: 'What the renderer does',
    settings: { columns: 2 },
    content: `* Feature Tour
** What the renderer does

Verse: A chord sits over the [C]character it names,
right where the [G]sound changes.

Chorus: The words before a colon are a [F]label.
A blank line starts a new [C]block.

Bridge: [C] [G] [Am] [F]

Outro: A line of only chords is an instrumental,
and it renders a little larger.
`,
  },
];

/**
 * When every seeded row was last changed, on every device.
 *
 * A fixed moment in the past, not the boot's clock, for the same reason the ids
 * below are fixed: two devices must seed the *same* rows, so sync sees one copy
 * of each rather than uploading a starter library per device. Being in the past is
 * what makes a shared id safe: any edit or delete the user ever made is newer, so
 * a device seeded later never wins over it (per-row LWW on `updatedAt`).
 */
export const SEED_EPOCH = Date.UTC(2026, 0, 1);

/** A seeded row's id: fixed, so every device's copy is the same row. */
function seedId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** The guide song's id, the same on every device (see `seedId`). */
export const GUIDE_SONG_ID = seedId(1);

/** Songbooks reference songs by index into `SEED_SONGS`, resolved to ids below. */
const SEED_BOOKS: readonly {
  name: string;
  subtitle: string;
  songs: number[];
}[] = [
  {
    name: 'Sunday Set',
    subtitle: 'A short set to play through',
    songs: [0, 3, 1],
  },
];

function buildSongs(now: number): Song[] {
  return SEED_SONGS.map((s, i) => ({
    id: seedId(0x100 + i),
    // Spread the timestamps so "recently changed" has a real order rather than a
    // five-way tie — the first entry reads as the most recent of these. All of them
    // sit *behind* `now`, which the guide song keeps, so the tour stays the row
    // `SongsPresenter.autoSelect` opens on a first run.
    createdAt: now - (i + 1) * 1000,
    updatedAt: now - (i + 1) * 1000,
    deletedAt: null,
    name: s.name,
    content: s.content,
    favorite: s.favorite ?? false,
    settings: s.settings ?? {},
    cache: { title: s.title, subtitle: s.subtitle },
  }));
}

function buildBooks(now: number, songs: readonly Song[]): Songbook[] {
  return SEED_BOOKS.map((b, i) => ({
    id: seedId(0x200 + i),
    createdAt: now - i * 1000,
    updatedAt: now - i * 1000,
    deletedAt: null,
    name: b.name,
    title: b.name,
    subtitle: b.subtitle,
    author: '',
    settings: {},
    entries: b.songs.map((index) => songs[index].id),
  }));
}

/** The rows a fresh library is born with, the guide song aside. */
export interface StarterLibrary {
  readonly songs: readonly Song[];
  readonly books: readonly Songbook[];
}

/**
 * Build the starter rows, stamped relative to `now`.
 *
 * Pure: it takes no database and writes nothing, so it cannot decide *whether* a
 * library should have this content — `applyFirstRun` owns that question and the
 * write. Keeping the two apart is what lets the guide song and these rows land
 * together, behind one emptiness check, in one transaction.
 *
 * `now` is passed in rather than read here so every row in that one write shares a
 * clock, and so a test can pin it.
 */
export function starterLibrary(now: number): StarterLibrary {
  const songs = buildSongs(now);
  return { songs, books: buildBooks(now, songs) };
}
