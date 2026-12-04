// SongSiteFlow — the Song site dialog and the Song preview dialog's one state
// (plans/import-chord-sheets.md phase 6, Q15–Q20, Q59–Q62; ADR-0020).
//
// Driven with a fake SongSiteService, so nothing here reaches the function.

import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import type { Song } from '@achordeon/shared/domain';
import { MemoryEntitySource } from '../persistence/memory-entity-source';
import { PagedRepository } from '../persistence/paged-repository';
import { SONG_REPOSITORY, songPagingConfig } from '../stores/repositories';
import { provideAchordeonData } from '../providers';
import { SongSiteFlow } from './song-site-flow';
import {
  SongSiteError,
  SongSiteService,
  type SongSiteFound,
  type SongSiteSong,
} from './song-site-service';

/** As plnyzpevnik writes it: ChordPro, German chords, no {title}. */
const POHODA: SongSiteSong = {
  title: 'Pohoda',
  artist: 'Sám Sebou',
  versions: [
    {
      site: 1,
      label: 'Version 1',
      text: '{start_of_verse: P1}\n[Ami]Dnes ráno [H7]kávou\n{end_of_verse}',
      format: 'chordpro',
      url: 'https://plnyzpevnik.cz/zpevnik/sam-sebou/pohoda',
    },
  ],
};

const SITES = [
  { site: 1, name: 'Plný zpěvník', urlHint: 'plnyzpevnik.cz' },
  { site: 2, name: 'Velký zpěvník', urlHint: 'velkyzpevnik.cz' },
];

const SOURCES = [
  { site: 1, id: 'sam-sebou/pohoda' },
  { site: 2, id: 'sam-sebou/pohoda' },
];

const FOUND: SongSiteFound = {
  hits: [{ title: 'Pohoda', artist: 'Sám Sebou', sources: SOURCES }],
  unavailable: [],
};

function setup() {
  const songSites = {
    isAvailable: () => true,
    sites: jest.fn(async () => SITES),
    find: jest.fn(async (): Promise<SongSiteFound> => FOUND),
    song: jest.fn(async (): Promise<SongSiteSong> => {
      throw new Error('no song set up');
    }),
  };
  const source = new MemoryEntitySource<Song>([]);
  TestBed.configureTestingModule({
    providers: [
      ...provideAchordeonData(),
      { provide: SongSiteService, useValue: songSites },
      {
        provide: SONG_REPOSITORY,
        useValue: new PagedRepository(source, songPagingConfig),
      },
    ],
  });
  return { flow: TestBed.inject(SongSiteFlow), songSites, source };
}

describe('SongSiteFlow', () => {
  it('opens on the search, knowing which sites it can read', async () => {
    const { flow } = setup();
    await flow.open();
    expect(flow.isOpen()).toBe(true);
    expect(flow.view()).toBe('search');
    expect(flow.sites()).toEqual(SITES);
  });

  it('searches every site for what was typed, and keeps the one list', async () => {
    const { flow, songSites } = setup();
    await flow.open();
    await flow.submit('  pohoda ');
    expect(songSites.find).toHaveBeenCalledWith('pohoda');
    expect(flow.query()).toBe('  pohoda ');
    expect(flow.found()).toEqual(FOUND);
  });

  it('opens a pasted link straight in the preview, converted into English', async () => {
    const { flow, songSites } = setup();
    songSites.song.mockResolvedValue(POHODA);
    await flow.open();
    await flow.submit('https://plnyzpevnik.cz/zpevnik/sam-sebou/pohoda ');
    expect(songSites.find).not.toHaveBeenCalled();
    expect(songSites.song).toHaveBeenCalledWith({
      url: 'https://plnyzpevnik.cz/zpevnik/sam-sebou/pohoda',
    });
    expect(flow.view()).toBe('preview');
    expect(flow.preview()).toEqual({
      song: POHODA,
      version: 0,
      name: 'Pohoda – Sám Sebou',
      content: '* Pohoda\n** Sám Sebou\n\nP1: [Am]Dnes ráno [B7]kávou\n',
    });
  });

  it('opens a result from all its sites, and Back finds the search as it was', async () => {
    const { flow, songSites } = setup();
    songSites.song.mockResolvedValue(POHODA);
    await flow.open();
    await flow.submit('pohoda');
    await flow.choose(SOURCES);
    expect(songSites.song).toHaveBeenCalledWith({ sources: SOURCES });
    expect(flow.view()).toBe('preview');

    flow.back();
    expect(flow.view()).toBe('search');
    expect(flow.query()).toBe('pohoda');
    expect(flow.found()).toEqual(FOUND);
    expect(songSites.find).toHaveBeenCalledTimes(1);
  });

  it('shows another version when one is chosen, from whichever site', async () => {
    const { flow, songSites } = setup();
    songSites.song.mockResolvedValue({
      ...POHODA,
      versions: [
        ...POHODA.versions,
        {
          site: 2,
          label: '',
          // A chord sheet: a chord row above the words, a Czech minor.
          text: 'Hmi    D\nJinak tu je',
          format: 'chord-sheet',
          url: 'https://www.velkyzpevnik.cz/sam-sebou/pohoda',
        },
      ],
    });
    await flow.open();
    await flow.choose(SOURCES);
    flow.chooseVersion(1);
    expect(flow.preview()?.version).toBe(1);
    expect(flow.preview()?.content).toBe(
      '* Pohoda\n** Sám Sebou\n\n[Bm]Jinak t[D]u je\n',
    );
    // There is no third version.
    flow.chooseVersion(2);
    expect(flow.preview()?.version).toBe(1);
  });

  it('keeps a failure for the dialog to word, and stays on the search', async () => {
    const { flow, songSites } = setup();
    songSites.song.mockRejectedValue(new SongSiteError('unsupported-url'));
    await flow.open();
    await flow.submit('https://example.com/song');
    expect(flow.failure()).toBe('unsupported-url');
    expect(flow.view()).toBe('search');
    expect(flow.isBusy()).toBe(false);
  });

  it('imports the preview as one new song, and closes', async () => {
    const { flow, songSites, source } = setup();
    songSites.song.mockResolvedValue(POHODA);
    await flow.open();
    await flow.choose(SOURCES);
    const id = await flow.importSong();

    const songs = await source.all();
    expect(songs.map((s) => [s.id, s.name, s.content, s.settings])).toEqual([
      [
        id,
        'Pohoda – Sám Sebou',
        '* Pohoda\n** Sám Sebou\n\nP1: [Am]Dnes ráno [B7]kávou\n',
        {},
      ],
    ]);
    expect(songs[0].cache).toEqual({ title: 'Pohoda', subtitle: 'Sám Sebou' });
    expect(flow.isOpen()).toBe(false);
  });

  it('asks nothing for fewer than two characters', async () => {
    const { flow, songSites } = setup();
    await flow.open();
    await flow.submit(' p ');
    expect(songSites.find).not.toHaveBeenCalled();
    expect(songSites.song).not.toHaveBeenCalled();
  });
});
