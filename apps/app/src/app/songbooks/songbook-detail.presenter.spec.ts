import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import {
  DownloadService,
  ExportService,
  ParserService,
  RenderService,
  SessionStore,
  SettingsStore,
  ShareLinkService,
  SongStore,
  SongbookStore,
  SyncService,
  type PulledRows,
} from '@achordeon/shared/data-access';
import type { Song, Songbook } from '@achordeon/shared/domain';
import { ListSortMemory, ReturnUrl, UiStore } from '../shared/layout';
import { PrintOptionsStore } from '../shared/transfer';
import { SongbookViewMemory } from './songbook-view-memory';
import { SongbookDetailPresenter } from './songbook-detail.presenter';

const BOOK: Songbook = {
  id: 'b1',
  name: 'Campfire',
  title: '',
  subtitle: '',
  author: '',
  settings: {},
  entries: ['s1'],
  createdAt: 1,
  updatedAt: 100,
  deletedAt: null,
};

const song = (id: string, name: string): Song => ({
  id,
  name,
  content: '',
  favorite: false,
  settings: {},
  cache: { title: name, subtitle: '' },
  createdAt: 1,
  updatedAt: 100,
  deletedAt: null,
});

// A pull brings another device's version of the open book. The page kept the
// copy it loaded, and its next edit wrote that copy back whole with a fresh
// timestamp, undoing the other device's changes everywhere.
describe('SongbookDetailPresenter — after a pull changes the open book', () => {
  let stored: Songbook;
  let storedSongs: Map<string, Song>;
  let upsert: jest.Mock;
  let listeners: ((rows: PulledRows) => void)[];
  let presenter: SongbookDetailPresenter;

  const pull = async (rows: Partial<PulledRows>) => {
    for (const l of listeners) l({ songs: [], songbooks: [], ...rows });
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };

  beforeEach(async () => {
    stored = BOOK;
    storedSongs = new Map([['s1', song('s1', 'Wonderwall')]]);
    upsert = jest.fn(async () => undefined);
    listeners = [];
    TestBed.configureTestingModule({
      providers: [
        SongbookDetailPresenter,
        {
          provide: SongbookStore,
          useValue: { byId: async () => stored, upsert },
        },
        {
          provide: SongStore,
          useValue: { byId: async (id: string) => storedSongs.get(id) },
        },
        {
          provide: SyncService,
          useValue: {
            pushSoon: jest.fn(),
            onPulled: (l: (rows: PulledRows) => void) => {
              listeners.push(l);
              return () => undefined;
            },
          },
        },
        { provide: SongbookViewMemory, useValue: { take: () => null } },
        { provide: SessionStore, useValue: {} },
        { provide: SettingsStore, useValue: {} },
        { provide: DownloadService, useValue: {} },
        { provide: ExportService, useValue: {} },
        { provide: ShareLinkService, useValue: {} },
        { provide: ParserService, useValue: {} },
        { provide: RenderService, useValue: {} },
        { provide: ReturnUrl, useValue: {} },
        { provide: UiStore, useValue: {} },
        { provide: PrintOptionsStore, useValue: {} },
        { provide: Router, useValue: {} },
        { provide: ListSortMemory, useValue: {} },
        { provide: ActivatedRoute, useValue: {} },
      ],
    });
    presenter = TestBed.inject(SongbookDetailPresenter);
    await presenter.load('b1');
  });

  afterEach(() => TestBed.resetTestingModule());

  it('renames on top of the pulled version, keeping its entries', async () => {
    stored = { ...BOOK, entries: ['s1', 's2'], updatedAt: 200 };
    storedSongs.set('s2', song('s2', 'Yesterday'));
    await pull({ songbooks: ['b1'] });

    await presenter.rename('Campfire Classics');

    expect(upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'Campfire Classics',
        entries: ['s1', 's2'],
      }),
    );
  });

  it('shows a pulled song under its new name', async () => {
    storedSongs.set('s1', {
      ...song('s1', 'Wonderwall (live)'),
      updatedAt: 200,
    });
    await pull({ songs: ['s1'] });

    expect(presenter.entries().map((r) => r.name)).toEqual([
      'Wonderwall (live)',
    ]);
  });
});
