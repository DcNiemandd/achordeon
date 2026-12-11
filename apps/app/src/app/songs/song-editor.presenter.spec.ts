// SongEditorPresenter — the autosave's exits (Epic 5 ▸ subtask 4)
// Spec: PRD-INFRASTRUCTURE.md §5 ("local work is never lost"), ADR-0004
//
// There is no Save button, so every edit's survival rests on the debounce being
// flushed on the way out. `onDestroy` covers the in-app route; these cover the
// exit the framework cannot see — a full page load.

import { TestBed } from '@angular/core/testing';
import { DOCUMENT } from '@angular/core';
import {
  DownloadService,
  ExportService,
  ParserService,
  RenderService,
  SessionStore,
  SettingsStore,
  ShareLinkService,
  SongStore,
  SyncService,
  defaultGlobalSettings,
} from '@achordeon/shared/data-access';
import { ChordTheory, type Song } from '@achordeon/shared/domain';
import { TonalChordTheory } from '@achordeon/shared/chord-theory';
import { UiStore } from '../shared/layout';
import { SongEditorPresenter } from './song-editor.presenter';

const SONG: Song = {
  id: 's1',
  name: 'Alpha',
  content: 'a line',
  favorite: false,
  settings: {},
  cache: { title: '', subtitle: '' },
  createdAt: 0,
  updatedAt: 0,
  deletedAt: null,
};

/**
 * A document whose listeners can be fired by hand.
 *
 * The real events are the point of these tests, and jsdom will not dispatch a
 * `beforeunload` that means anything — so the seam is the `DOCUMENT` the
 * presenter injects, and firing is calling what it registered.
 */
class FakeDocument {
  visibilityState: DocumentVisibilityState = 'visible';
  readonly onDocument = new Map<string, EventListener>();
  readonly onWindow = new Map<string, EventListener>();

  readonly defaultView = {
    addEventListener: (type: string, handler: EventListener) => {
      this.onWindow.set(type, handler);
    },
    removeEventListener: (type: string) => {
      this.onWindow.delete(type);
    },
  };

  addEventListener(type: string, handler: EventListener): void {
    this.onDocument.set(type, handler);
  }

  removeEventListener(type: string): void {
    this.onDocument.delete(type);
  }

  /** Fire a window event, as the browser would on the way out of the page. */
  fire(type: string): void {
    this.onWindow.get(type)?.(new Event(type));
  }

  /** Fire a document event — `visibilitychange` reads the state, so set it. */
  fireOnDocument(type: string): void {
    this.onDocument.get(type)?.(new Event(type));
  }
}

describe('SongEditorPresenter — flushing on the way out of the page', () => {
  let doc: FakeDocument;
  let upsert: jest.Mock;
  let byId: jest.Mock;
  let presenter: SongEditorPresenter;
  /** What the sync hands its pull listeners. */
  let pulled: ((ids: { songs: string[]; songbooks: string[] }) => void)[];
  /** What the editor last told the sync about its unsaved typing. */
  let setEditPending: jest.Mock;

  /** What the last write stored, or `undefined` if nothing was written. */
  const written = (): Song | undefined =>
    upsert.mock.calls.at(-1)?.[0] as Song | undefined;

  beforeEach(async () => {
    doc = new FakeDocument();
    upsert = jest.fn(async () => undefined);
    byId = jest.fn(async () => SONG);
    pulled = [];
    setEditPending = jest.fn();

    TestBed.configureTestingModule({
      providers: [
        SongEditorPresenter,
        { provide: ChordTheory, useClass: TonalChordTheory },
        { provide: DOCUMENT, useValue: doc },
        {
          provide: SongStore,
          useValue: {
            entities: () => [SONG],
            byId,
            upsert,
            refresh: jest.fn(async () => undefined),
          },
        },
        { provide: SessionStore, useValue: { setCurrentSong: jest.fn() } },
        {
          provide: ParserService,
          useValue: {
            parse: (content: string) => ({ content, warnings: [] }),
            createReparser: () => ({ schedule: jest.fn(), cancel: jest.fn() }),
          },
        },
        {
          provide: RenderService,
          useValue: { layout: () => ({}), emit: () => '' },
        },
        {
          provide: SettingsStore,
          useValue: { global: () => defaultGlobalSettings() },
        },
        { provide: UiStore, useValue: { isSongDark: () => false } },
        {
          provide: SyncService,
          useValue: {
            pushSoon: jest.fn(),
            setEditPending,
            onPulled: (listener: (typeof pulled)[number]) => {
              pulled.push(listener);
              return () => pulled.splice(pulled.indexOf(listener), 1);
            },
          },
        },
        { provide: DownloadService, useValue: {} },
        { provide: ExportService, useValue: {} },
        { provide: ShareLinkService, useValue: {} },
      ],
    });

    presenter = TestBed.inject(SongEditorPresenter);
    await presenter.load('s1');
    upsert.mockClear();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('holds a just-made setting until the debounce, so a page load could outrun it', () => {
    presenter.patchSettings({ bodyFont: 'courierprime' });

    // The record on screen already has it; IndexedDB does not. This is the whole
    // window the bug lived in.
    expect(presenter.song()?.settings).toEqual({ bodyFont: 'courierprime' });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('flushes the pending setting on beforeunload', () => {
    presenter.patchSettings({ bodyFont: 'courierprime' });

    doc.fire('beforeunload');

    // Called synchronously, before the handler returns: a full page load leaves
    // no later moment (`pagehide` is already the teardown).
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(written()?.settings).toEqual({ bodyFont: 'courierprime' });
  });

  it('flushes pending keystrokes on beforeunload', () => {
    presenter.setContent('a line\nand another');

    doc.fire('beforeunload');

    expect(written()?.content).toBe('a line\nand another');
  });

  // The leave-page warning is the sync's flag, and the sync only sees saved
  // rows. Typing inside the save debounce left the tab with no warning.
  it('tells the sync about typing until it is saved', async () => {
    presenter.setContent('not saved yet');
    expect(setEditPending).toHaveBeenLastCalledWith(true);

    await presenter.flushSave();

    expect(upsert).toHaveBeenCalledTimes(1);
    expect(setEditPending).toHaveBeenLastCalledWith(false);
  });

  it('tells the sync about a rename and a setting until they are saved', async () => {
    presenter.rename('Renamed');
    expect(setEditPending).toHaveBeenLastCalledWith(true);
    await presenter.flushSave();
    expect(setEditPending).toHaveBeenLastCalledWith(false);

    presenter.patchSettings({ bodyFont: 'courierprime' });
    expect(setEditPending).toHaveBeenLastCalledWith(true);
  });

  // The edit was marked saved before the write. A write that failed (storage
  // full, the database closed) dropped it, and nothing tried again.
  describe('when a save fails', () => {
    beforeEach(() => {
      upsert.mockRejectedValueOnce(new Error('QuotaExceededError'));
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('keeps the edit and writes it on the next save', async () => {
      presenter.setContent('kept after a failed write');

      await presenter.flushSave();
      await presenter.flushSave();

      expect(upsert).toHaveBeenCalledTimes(2);
      expect(written()?.content).toBe('kept after a failed write');
    });

    it('keeps the leave-page warning up while the edit is unsaved', async () => {
      presenter.setContent('not stored');

      await presenter.flushSave();

      expect(setEditPending).toHaveBeenLastCalledWith(true);
    });

    it('keeps a rename over a pulled version after a failed write', async () => {
      presenter.rename('Mine');

      await presenter.flushSave();
      byId.mockResolvedValueOnce({ ...SONG, name: 'Theirs', updatedAt: 9e12 });
      pulled.forEach((listener) => listener({ songs: ['s1'], songbooks: [] }));
      await new Promise((r) => setTimeout(r, 0));
      await presenter.flushSave();

      expect(written()?.name).toBe('Mine');
    });
  });

  it('does not write twice when pagehide follows beforeunload', () => {
    presenter.patchSettings({ bodyFont: 'courierprime' });

    doc.fire('beforeunload');
    doc.fire('pagehide');

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('still flushes when the tab is hidden without unloading', () => {
    presenter.setContent('typed and swapped away');
    doc.visibilityState = 'hidden';

    doc.fireOnDocument('visibilitychange');

    expect(written()?.content).toBe('typed and swapped away');
  });

  it('stops listening to the page once the editor is destroyed', () => {
    presenter.patchSettings({ bodyFont: 'courierprime' });

    // Leaving the editor in-app: the destroy hook flushes, and the listeners go
    // with it — a later unload is not this editor's business.
    TestBed.resetTestingModule();
    expect(upsert).toHaveBeenCalledTimes(1);

    doc.fire('beforeunload');
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  // A pull brings another device's version in while the song is open. The
  // editor kept the copy it loaded, and its next save wrote that whole stale
  // copy back with a fresh timestamp, over the other device's work.
  describe('after a pull changes the open song', () => {
    const pull = async () => {
      for (const listener of pulled) listener({ songs: ['s1'], songbooks: [] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    it('shows the pulled version when nothing is being edited', async () => {
      byId.mockResolvedValue({
        ...SONG,
        content: 'theirs',
        updatedAt: SONG.updatedAt + 10,
      });
      await pull();
      expect(presenter.content()).toBe('theirs');
    });

    it('saves an edit on top of the pulled version, not the loaded one', async () => {
      presenter.setContent('mine');
      byId.mockResolvedValue({
        ...SONG,
        name: 'Renamed there',
        favorite: true,
        updatedAt: SONG.updatedAt + 10,
      });
      await pull();
      await presenter.flushSave();

      expect(written()).toMatchObject({
        content: 'mine',
        name: 'Renamed there',
        favorite: true,
      });
    });
  });
});
