// Songbook detail presenter — Epic 6 ▸ subtasks 2–6
// Spec: CONTEXT.md §Songbook, §Song explorer; PRD-UI-SHELL.md §3, §4

import {
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  DEFAULT_SORT_DIR,
  DownloadService,
  ExportService,
  ShareLinkService,
  ParserService,
  RenderService,
  SessionStore,
  SettingsStore,
  SongStore,
  SongbookStore,
  SyncService,
  type PulledRows,
} from '@achordeon/shared/data-access';
import {
  foldForSearch,
  resolveSettings,
  resolveSongbookPrint,
  type Song,
  type Songbook,
  type SongbookPrint,
  type Uuid,
} from '@achordeon/shared/domain';
import { ListSortMemory, ReturnUrl, UiStore } from '../shared/layout';
import { SongbookViewMemory } from './songbook-view-memory';
import {
  RowSelection,
  type ExplorerSort,
  type ExplorerSortDir,
  type RowSelect,
  type SongRow,
  type SortChange,
} from '../shared/song-explorer';
import {
  CHORDPRO_FORMAT,
  DATA_FORMAT,
  SHARE_LINK_FORMAT,
  PrintOptionsStore,
  composeSongbookChoice,
  toDevicePrintOptions,
  type DownloadProgress,
  type SongbookPdfChoice,
} from '../shared/transfer';
import {
  insertEntries,
  insertionIndex,
  moveEntries,
  moveEntriesTo,
  removeEntries,
  shiftSelection,
  type InsertPosition,
  type MoveWhere,
} from './entry-ops';

/**
 * The songbook builder's half of the app's state.
 *
 * Signals in, commands out (PRD-UI-SHELL.md §3). It serves a stored `Songbook`
 * and only that. The virtual *All songs* used to be a second, record-less kind of
 * book here — a screen you could open to sort the library under a songbook's
 * heading — but it cannot be opened any more and its order is asked for in the
 * Stage picker, where the answer shows. So `/songbooks/all-songs` is now an id
 * with no record, and reads as one.
 */
@Injectable()
export class SongbookDetailPresenter {
  private readonly books = inject(SongbookStore);
  private readonly songs = inject(SongStore);
  private readonly sync = inject(SyncService);
  private readonly session = inject(SessionStore);
  private readonly settings = inject(SettingsStore);
  private readonly downloads = inject(DownloadService);
  private readonly exporter = inject(ExportService);
  private readonly shareLinks = inject(ShareLinkService);
  private readonly parser = inject(ParserService);
  private readonly renderer = inject(RenderService);
  private readonly returnUrl = inject(ReturnUrl);
  /** The dark page, for this page's single-song preview. The book's print
   * preview has a moon of its own, in `/songbooks` pane B. */
  private readonly ui = inject(UiStore);
  private readonly viewMemory = inject(SongbookViewMemory);
  private readonly print = inject(PrintOptionsStore);
  private readonly router = inject(Router);
  private readonly sortMemory = inject(ListSortMemory);

  /** What the download dialog opens on: the device's last-used paper (#3)
   * composed with this book's own print structure, so its title page / summary /
   * page-number choices show pre-filled and match its preview. */
  readonly downloadInitial = computed<SongbookPdfChoice>(() =>
    composeSongbookChoice(this.print.options(), this._book()?.print),
  );

  private readonly route = inject(ActivatedRoute);

  constructor() {
    // A pull can bring another device's version of the open book, or of songs
    // in it. The book is this page's own copy, and every edit here writes that
    // copy back whole with a fresh timestamp, so it has to be re-read first:
    // otherwise the next rename or reorder undid the other device's work.
    const stop = this.sync.onPulled((rows) => void this.takePulled(rows));
    inject(DestroyRef).onDestroy(stop);
  }

  private async takePulled(rows: PulledRows): Promise<void> {
    const id = this._id();
    if (id && rows.songbooks.includes(id)) {
      const stored = await this.books.byId(id);
      const mine = this._book();
      if (stored && mine && stored.updatedAt > mine.updatedAt) {
        this._book.set(stored);
        this._isFound.set(stored.deletedAt === null);
      }
    }
    // Songs the book shows by name: read the pulled ones again, in place.
    const stale = rows.songs.filter((songId) => this._songsById().has(songId));
    if (stale.length > 0) {
      const fresh = await Promise.all(stale.map((s) => this.songs.byId(s)));
      const next = new Map(this._songsById());
      for (const song of fresh) if (song) next.set(song.id, song);
      this._songsById.set(next);
    }
    // And any slot the new version added.
    await this.hydrate();
  }

  /** The book being built, or null for the virtual one (and while loading). */
  private readonly _book = signal<Songbook | null>(null);
  private readonly _id = signal<Uuid>('');

  readonly id = this._id.asReadonly();

  /** True when the Perform button should be active: a book with entries. */
  readonly canPerform = computed(() => (this._book()?.entries.length ?? 0) > 0);

  /** True once the route's book is known — a missing id must not read as empty. */
  private readonly _isFound = signal(false);
  readonly isFound = this._isFound.asReadonly();

  /**
   * The book's name — and **empty, not "All songs", while a real one loads**.
   *
   * The fallback used to be the virtual name for any null book, which is a lie
   * for the two ticks a deep link takes to read its record. It is also load
   * bearing: the action bar's heading is a rename field bound to this, so a
   * value that arrives late overwrites what the user has already typed into it.
   */
  readonly name = computed(() => this._book()?.name ?? '');

  // --- Pane A: the library, in reduced-capability form. -------------------
  //
  // …and, for the virtual All songs, the book itself: that screen has no library
  // pane, because there is nothing to add to it, so this window is what `entries`
  // draws (see below). One query, one order, one answer to "which songs".

  readonly rows = computed<SongRow[]>(() =>
    this.songs.live().map((song, index) => ({
      id: song.id,
      position: index,
      name: song.name,
      title: song.cache.title,
      subtitle: song.cache.subtitle,
      isFavorite: song.favorite,
    })),
  );

  /**
   * The library selection — **this screen's, not the app's**.
   *
   * It used to be `SessionStore`'s one set, so songs ticked in the Songs module
   * arrived here already selected and armed against the Add buttons (see
   * `RowSelection`).
   */
  private readonly selection = new RowSelection();

  readonly selectedIds = this.selection.ids;
  readonly currentId = this.session.currentSongId;
  readonly isLoaded = this.songs.loaded;

  /**
   * Load the book and the library behind it.
   *
   * The book is read from the **repository**, not the songbook window: this is a
   * deep link (the in-use delete warning links straight here), so the list it
   * came from may never have been loaded.
   */
  async load(id: string): Promise<void> {
    this._id.set(id);
    this.slotSelection.clear();
    this._currentSlotKey.set(null);
    this._searchTerm.set('');
    this._matchCursor.set(0);
    const book = await this.books.byId(id);
    this._book.set(book ?? null);
    this._isFound.set(book !== undefined && book.deletedAt === null);
    await this.hydrate();
    this.restoreView(id);
  }

  /**
   * Put back the ticks and the scroll from just before an Edit press, if this
   * load is the return trip for the very book they were captured on.
   *
   * The preview dialog itself reopens from the URL (`?preview=`), and search /
   * sort come back with it — those the address bar carries. This is the
   * remainder: a multi-row selection and where each list was scrolled to, which
   * the presenter held and lost when the page was torn down for the editor. The
   * scroll cannot be applied here — the lists have not drawn their windows yet —
   * so it is parked for the page to lay on once they have.
   */
  private restoreView(id: string): void {
    const view = this.viewMemory.take(id);
    if (!view) {
      return;
    }
    this.selection.set(view.selectedIds);
    this.slotSelection.set(view.selectedSlots);
    this._currentSlotKey.set(view.currentSlot);
    this._pendingScroll.set({
      library: view.libraryOffset,
      entry: view.entryOffset,
    });
  }

  /**
   * Keep the store's query in line with the URL — the URL is the source of
   * truth for search and sort (§7), exactly as on `/songs`.
   *
   * **One query, whichever list this screen is showing.** For a stored book that
   * is pane A, the library you pick songs from; for the virtual *All songs* there
   * is no pane A, and the same window IS the book (see `entries`). Either way the
   * axis, the direction and favourites-first come from the address bar and go to
   * `SongStore`, which re-reads from page one on every change — so All songs is
   * sorted by the very machinery the Songs module's list is sorted by, rather
   * than by a second copy of the rules that could drift from it.
   */
  async syncQuery(params: {
    query: string;
    sort: ExplorerSort;
    dir?: ExplorerSortDir;
    isFavoritesFirst: boolean;
  }): Promise<void> {
    const isSortStale =
      params.sort !== this.songs.sort() || params.dir !== this.songs.dir();
    const isQueryStale = params.query !== this.songs.query();
    const isFavoriteStale =
      params.isFavoritesFirst !== this.songs.favoritesFirst();

    if (isSortStale) {
      await this.songs.setSort(params.sort, params.dir);
    }
    if (isFavoriteStale) {
      await this.songs.setFavoritesFirst(params.isFavoritesFirst);
    }
    if (isQueryStale) {
      await this.songs.setSearch(params.query);
    }
    if (
      !isSortStale &&
      !isQueryStale &&
      !isFavoriteStale &&
      !this.songs.loaded()
    ) {
      await this.songs.load();
    }
  }

  effectiveDir(sort: ExplorerSort, dir?: ExplorerSortDir): ExplorerSortDir {
    return dir ?? DEFAULT_SORT_DIR[sort];
  }

  loadMore(): void {
    void this.songs.loadMore();
  }

  setQuery(query: string): void {
    this.navigate({ q: query || null });
  }

  /** Remembered for every book's library pane (see `ListSortMemory`). */
  setSort(change: SortChange): void {
    const params = { sort: change.key, dir: change.dir ?? null };
    this.sortMemory.save('songbookLibrary', params);
    this.navigate(params);
  }

  setFavoritesFirst(isFirst: boolean): void {
    const params = { fav: isFirst ? '1' : null };
    this.sortMemory.save('songbookLibrary', params);
    this.navigate(params);
  }

  /** The row body: pick exactly this song, and make it the current one — so a
   * click is enough to then press Add (see `RowSelection`). */
  activate(id: Uuid): void {
    this.selection.selectOnly(id);
    this.session.setCurrentSong(id);
  }

  /** The library pane's checkbox — with Shift, the run of songs between the last
   * one picked and this, in the order the pane is showing them. */
  toggleSelect(select: RowSelect): void {
    if (select.isRange) {
      this.selection.extendTo(
        select.id,
        this.rows().map((row) => row.id),
      );
    } else {
      this.selection.toggle(select.id);
    }
  }

  clearSelection(): void {
    this.selection.clear();
  }

  /**
   * Favorite is a **library** fact, not a songbook one, so it survives the
   * reduced capability set: it changes nothing about this book and is the one
   * way to mark a song while you are picking (CONTEXT.md §Song explorer).
   */
  async toggleFavorite(id: Uuid): Promise<void> {
    const song = this.songs.entities().find((s) => s.id === id);
    if (song) {
      await this.songs.upsert({
        ...song,
        favorite: !song.favorite,
        updatedAt: Date.now(),
      });
      await this.songs.refresh();
      this.sync.pushSoon();
    }
  }

  /**
   * The current book's slots, in order.
   *
   * One list for both kinds of book: the stored one carries its own `entries`,
   * the virtual one *is* the library — the window of it the sort and the search
   * in the URL have asked for. Everything downstream reads this and never has to
   * ask which book it is looking at.
   */
  readonly entryIds = computed<readonly Uuid[]>(
    () => this._book()?.entries ?? [],
  );

  // --- Pane B: the songbook's own order. ----------------------------------

  /**
   * The songs an entry list needs to name its slots.
   *
   * Kept beside the window rather than read out of it: an entry may point at a
   * song the explorer's current query never returned — a search is on, or the
   * book is longer than the loaded page — and a slot that renders as blank
   * because of what is typed in the search box is not a slot the user can work
   * with.
   */
  private readonly _songsById = signal<ReadonlyMap<Uuid, Song>>(new Map());

  /**
   * Which **slots** are ticked, by slot key — the same `RowSelection` the
   * library list uses, so both panes answer a click identically (the row picks
   * one, the checkbox extends). The key is the position, never the song id: the
   * same song may fill several slots and they are not interchangeable.
   */
  private readonly slotSelection = new RowSelection();

  readonly selectedSlots = this.slotSelection.ids;

  /** The ticked slots as indexes, which is what `entry-ops` speaks. */
  private selectedIndexes(): Set<number> {
    return new Set([...this.slotSelection.ids()].map(Number));
  }

  /**
   * The songbook's slots, in the **same row shape the library list uses** — it
   * is the same component (`ENTRY_CAPABILITIES`), so it is the same contract.
   *
   * **Two books, one list.** A stored book's rows are slots: keyed by position,
   * because the same song may fill several of them, and named from songs fetched
   * by id (`hydrate`). The virtual *All songs* has no slots — its rows are the
   * library itself, so they are keyed by song id and named from the window the
   * sort already ordered. Marking them `isReadOnly` is what tells the row there
   * is nothing here to rename, remove or reorder.
   */
  readonly entries = computed<SongRow[]>(() => {
    const byId = this._songsById();
    return this.entryIds().map((songId, index) => {
      const song = byId.get(songId);
      return {
        id: String(index),
        position: index,
        // A slot whose song is gone should not exist — deleting a song cascades
        // out of every songbook — so this names the fault rather than drawing a
        // blank row that looks like a bug in the list.
        name: song?.name ?? $localize`:@@entries.missing:Missing song`,
        title: song?.cache.title ?? '',
        subtitle: song?.cache.subtitle ?? '',
        isFavorite: false,
      };
    });
  });

  /** The slot the user last clicked, which is not derivable from the song. */
  private readonly _currentSlotKey = signal<string | null>(null);

  /**
   * The slot the rest of the app is pointing at, or null.
   *
   * Rows are keyed by slot, so "the current song" has to be translated into one
   * of them — and **the one you clicked**, not merely the first that holds that
   * song [corrected]. With a song in three slots, clicking the second lit the
   * first: the mark went to a twin, and two rows appeared active at once.
   *
   * The remembered slot is only honoured while it still holds the current song.
   * When the song was made current from somewhere else — Epic 5's in-use warning
   * links here with a song already selected — there is no clicked slot to
   * honour, and the first one holding it is the honest answer.
   */
  readonly currentSlot = computed(() => {
    const current = this.session.currentSongId();
    if (current === null) {
      return null;
    }
    const ids = this.entryIds();
    const clicked = this._currentSlotKey();
    if (clicked !== null && ids[Number(clicked)] === current) {
      return clicked;
    }
    const at = ids.findIndex((songId) => songId === current);
    return at === -1 ? null : String(at);
  });

  /** The entry list's checkbox. The order a range runs through is the book's own
   * — the slots as they sit, which is what the numbers down the list say. */
  toggleSelectSlot(select: RowSelect): void {
    if (select.isRange) {
      this.slotSelection.extendTo(
        select.id,
        this.entries().map((row) => row.id),
      );
    } else {
      this.slotSelection.toggle(select.id);
    }
  }

  /** A click on a slot's body: pick just it, and make its song current. */
  activateSlot(key: string): void {
    this.slotSelection.selectOnly(key);
    const songId = this.entryIds()[Number(key)];
    if (songId !== undefined) {
      this._currentSlotKey.set(key);
      this.session.setCurrentSong(songId);
    }
  }

  clearSlotSelection(): void {
    this.slotSelection.clear();
  }

  // --- Pane B: find-and-jump over the entries (UX ▸ songbook) --------------
  //
  // A search that **navigates, never filters**: the visible row set never
  // changes, so a slot you can see stays where it is. Typing moves a read-only
  // cursor to the first match, and it drives ONLY the single-row `is-current`
  // highlight (via `_currentSlotKey`) — the checkbox slot-selection is left
  // untouched, so a search never arms reorder or remove.

  private readonly _searchTerm = signal('');
  readonly searchTerm = this._searchTerm.asReadonly();

  /** Where the cursor sits within `searchMatches` — a position in the match
   * list, wrapped at both ends, not a slot index. */
  private readonly _matchCursor = signal(0);

  /**
   * The slot indexes (book order) whose folded name / title / subtitle /
   * content contain the folded, trimmed term. Empty term ⇒ no matches. Content
   * comes from the hydrated `_songsById`, the same songs the entry rows are
   * named from, so a match is always a slot the user can actually see.
   */
  readonly searchMatches = computed<number[]>(() => {
    const needle = foldForSearch(this._searchTerm().trim());
    if (!needle) {
      return [];
    }
    const byId = this._songsById();
    return this.entryIds().reduce<number[]>((matches, songId, index) => {
      const song = byId.get(songId);
      const haystack = foldForSearch(
        [
          song?.name ?? '',
          song?.cache.title ?? '',
          song?.cache.subtitle ?? '',
          song?.content ?? '',
        ].join('\n'),
      );
      if (haystack.includes(needle)) {
        matches.push(index);
      }
      return matches;
    }, []);
  });

  /** The matched slot the cursor names, or null — what the page scrolls to. */
  readonly focusedIndex = computed<number | null>(
    () => this.searchMatches()[this._matchCursor()] ?? null,
  );

  /** The "n / m" counter's numbers; `current` is 0 with no matches. */
  readonly matchPosition = computed(() => {
    const total = this.searchMatches().length;
    return { current: total ? this._matchCursor() + 1 : 0, total };
  });

  /** Set the term, jump the cursor to the first match, and light it. */
  setSearch(term: string): void {
    this._searchTerm.set(term);
    this._matchCursor.set(0);
    this.focusMatch();
  }

  nextMatch(): void {
    const total = this.searchMatches().length;
    if (total === 0) {
      return;
    }
    this._matchCursor.update((cursor) => (cursor + 1) % total);
    this.focusMatch();
  }

  prevMatch(): void {
    const total = this.searchMatches().length;
    if (total === 0) {
      return;
    }
    this._matchCursor.update((cursor) => (cursor - 1 + total) % total);
    this.focusMatch();
  }

  clearSearch(): void {
    this._searchTerm.set('');
    this._matchCursor.set(0);
  }

  /**
   * Point the current-slot highlight at the cursor's match. It writes
   * `_currentSlotKey` (so `currentSlot` resolves to that exact slot, not a twin)
   * and makes the slot's song current — and **never touches `slotSelection`**,
   * which is what keeps reorder / remove disarmed while searching.
   */
  private focusMatch(): void {
    const idx = this.searchMatches()[this._matchCursor()];
    if (idx === undefined) {
      return;
    }
    this._currentSlotKey.set(String(idx));
    const songId = this.entryIds()[idx];
    if (songId !== undefined) {
      this.session.setCurrentSong(songId);
    }
  }

  /**
   * Add the songs selected on the left into this book (songbooks/index.mdx).
   *
   * The songs go in **the order the library list is showing them**, not the
   * order they happened to be ticked: what you see is what you get, and a
   * selection has no order of its own to preserve.
   */
  async addSelected(where: InsertPosition): Promise<void> {
    const book = this._book();
    const selected = this.selection.ids();
    if (!book || selected.size === 0) {
      return;
    }
    const songIds = this.rows()
      .map((row) => row.id)
      .filter((id) => selected.has(id));
    const at = this.insertAt(where) ?? book.entries.length;

    await this.writeEntries(insertEntries(book.entries, songIds, at));
    // Select what just landed: the newly added slots occupy [at, at + count),
    // so the next Add aims below them and the reorder buttons act on them
    // straight away — you added these, so these are what you are working with.
    this.setSlotSelection(new Set(songIds.map((_, n) => at + n)));
    // The library ticks have done their job. Leaving them set invites a second,
    // accidental copy of the same set on the next press of Add.
    this.selection.clear();
  }

  /**
   * Where `where` would put them, right now — the number the Add buttons show
   * and the entry list draws a line at (fix: "there is no clear information
   * where it puts the songs").
   *
   * Null when there is nothing to add, so the preview does not promise a
   * position for a press that would do nothing.
   */
  insertAt(where: InsertPosition): number | null {
    const book = this._book();
    if (!book || this.selection.isEmpty()) {
      return null;
    }
    return insertionIndex(book.entries.length, this.selectedIndexes(), where);
  }

  /**
   * Reorder the selected slots (songbooks/index.mdx).
   *
   * Refused outright on the virtual book: *All songs* has a read-only order
   * (CONTEXT.md §Songbook), and there is no record to write a new one to.
   */
  async moveSelected(where: MoveWhere): Promise<void> {
    const book = this._book();
    if (!book || this.slotSelection.isEmpty()) {
      return;
    }
    const moved = moveEntries(book.entries, this.selectedIndexes(), where);
    await this.writeEntries(moved.entries);
    // The selection travels with the slots, or the next press moves whatever
    // happened to slide into those indexes.
    this.setSlotSelection(moved.selected);
  }

  /**
   * Move **one slot**, named by key — the row's own buttons, which act on the
   * row you are pointing at and never on the selection.
   *
   * The ticks are carried along rather than cleared: they belong to a different
   * gesture (the strip above), and a row move must not quietly disarm it. The
   * order is computed over a list of *positions* and then applied to both, so
   * the two can never disagree about where anything went.
   */
  async moveSlot(key: string, where: MoveWhere): Promise<void> {
    const book = this._book();
    const index = Number(key);
    if (!book || !Number.isInteger(index)) {
      return;
    }
    const positions = book.entries.map((_, at) => String(at));
    const moved = moveEntries(positions, new Set([index]), where);
    const wasSelected = this.selectedIndexes();

    await this.writeEntries(
      moved.entries.map((position) => book.entries[Number(position)]),
    );
    this.setSlotSelection(
      new Set(
        moved.entries
          .map((position, at) => (wasSelected.has(Number(position)) ? at : -1))
          .filter((at) => at >= 0),
      ),
    );
  }

  /**
   * A row dropped onto the entry list (Epic 14) — the drag half of the Add
   * buttons.
   *
   * **The selection rule is the buttons'**: a dragged row that is part of the
   * selection carries the whole of it, because that is what the user built the
   * selection for. Dragging a row that is *not* selected means that row and
   * nothing else — the gesture named its own subject, and hijacking it into the
   * selection would move songs the pointer never touched.
   */
  async dropIntoEntries(songId: string, at: number): Promise<void> {
    const book = this._book();
    if (!book) {
      return;
    }
    const selected = this.selection.ids();
    const songIds = selected.has(songId)
      ? this.rows()
          .map((row) => row.id)
          .filter((id) => selected.has(id))
      : [songId];

    await this.writeEntries(insertEntries(book.entries, songIds, at));
    this.setSlotSelection(
      shiftSelection(this.selectedIndexes(), at, songIds.length),
    );
    this.selection.clear();
  }

  /**
   * A slot dropped back into the entry list: a reorder to an arbitrary
   * boundary, which is the one thing the four move buttons cannot express.
   *
   * Same selection rule as the drop above, and the same reason.
   */
  async dropReorder(key: string, at: number): Promise<void> {
    const book = this._book();
    const index = Number(key);
    if (!book || !Number.isInteger(index)) {
      return;
    }
    const selected = this.selectedIndexes();
    const moving = selected.has(index) ? selected : new Set([index]);
    // Over a list of positions, then applied to both the order and the ticks —
    // the same trick `moveSlot` uses, and for the same reason: dragging an
    // *unselected* row still shifts every ticked index around it, and a
    // selection that stayed at its old numbers would come to mean other slots.
    const positions = book.entries.map((_, slot) => String(slot));
    const moved = moveEntriesTo(positions, moving, at);

    await this.writeEntries(
      moved.entries.map((position) => book.entries[Number(position)]),
    );
    this.setSlotSelection(
      new Set(
        moved.entries
          .map((position, slot) => (selected.has(Number(position)) ? slot : -1))
          .filter((slot) => slot >= 0),
      ),
    );
  }

  /**
   * Remove slots from this book. **No confirmation, on purpose**: nothing is
   * destroyed — the song stays in the library, and putting it back is two clicks
   * on the list already open beside it (CONTEXT.md §Delete vs Remove). A dialog
   * here would train the user to click through the one that guards a real
   * delete.
   */
  async removeSlots(keys: readonly string[]): Promise<void> {
    const book = this._book();
    if (!book || keys.length === 0) {
      return;
    }
    const dropped = new Set(keys.map(Number));
    await this.writeEntries(removeEntries(book.entries, dropped));
    // Every surviving index has shifted; nothing is left to point at, so the
    // selection goes rather than silently coming to mean other slots.
    this.slotSelection.clear();
  }

  /** Put back a slot selection that `entry-ops` computed in index form. */
  private setSlotSelection(indexes: ReadonlySet<number>): void {
    this.slotSelection.clear();
    for (const index of indexes) {
      this.slotSelection.toggle(String(index));
    }
  }

  // --- The book itself: name, title page, and its scope of the cascade. ----

  /** Title-page fields — **authored via GUI, never parsed** from any song's
   * content (PRD-DOMAIN-MODEL §Songbook; ADR-0001). */
  readonly titleFields = computed(() => ({
    title: this._book()?.title ?? '',
    subtitle: this._book()?.subtitle ?? '',
    author: this._book()?.author ?? '',
  }));

  /** This scope's sparse overrides (ADR-0006), for the settings panel. */
  readonly songbookSettings = computed(
    () => (this._book()?.settings ?? {}) as Record<string, unknown>,
  );

  /** The book's print structure, defaults filled in — the same SongbookPrint the
   * download dialog reads and writes, mounted through the shared control. */
  readonly songbookPrint = computed(() =>
    resolveSongbookPrint(this._book()?.print),
  );

  /** Write the book-bound print structure from the settings dialog. */
  async setPrint(print: SongbookPrint): Promise<void> {
    await this.patchBook({ print });
  }

  /**
   * What this scope inherits: the Global defaults, which are the only thing
   * below it in the cascade (ADR-0006). The panel needs them for the
   * "inherited" badge and as the value it draws while nothing is overridden.
   */
  readonly inheritedSettings = computed(
    () => this.settings.global() as Record<string, unknown>,
  );

  private readonly _isSettingsOpen = signal(false);
  readonly isSettingsOpen = this._isSettingsOpen.asReadonly();

  toggleSettings(): void {
    this._isSettingsOpen.update((open) => !open);
  }

  closeSettings(): void {
    this._isSettingsOpen.set(false);
  }

  async rename(name: string): Promise<void> {
    await this.patchBook({ name });
  }

  async setTitleField(
    field: 'title' | 'subtitle' | 'author',
    value: string,
  ): Promise<void> {
    await this.patchBook({ [field]: value });
  }

  /**
   * A sparse patch from the settings panel — **the songbook theme** that
   * re-styles every song performed in this book (CONTEXT.md §Render settings).
   *
   * `undefined` for a key means "reset to inherited", which at this scope is a
   * **deletion**, not a write of the global value: overrides are stored sparse
   * so the cascade can keep resolving through them (ADR-0006).
   */
  async patchSettings(patch: Record<string, unknown>): Promise<void> {
    const book = this._book();
    if (!book) {
      return;
    }
    const settings: Record<string, unknown> = { ...book.settings };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) {
        delete settings[key];
      } else {
        settings[key] = value;
      }
    }
    await this.patchBook({ settings: settings as Songbook['settings'] });
  }

  private async patchBook(changes: Partial<Songbook>): Promise<void> {
    const book = this._book();
    if (!book) {
      return;
    }
    const updated: Songbook = { ...book, ...changes, updatedAt: Date.now() };
    this._book.set(updated);
    await this.books.upsert(updated);
    // A reorder / metadata / settings commit is a coarse sync boundary
    // (ADR-0004) — schedule a debounced push. No-op unless sync is active.
    this.sync.pushSoon();
  }

  /** Persist a new order and keep the entry list able to name its slots. */
  private async writeEntries(entries: Uuid[]): Promise<void> {
    await this.patchBook({ entries });
    await this.hydrate();
  }

  /**
   * Fetch the songs this book's slots point at, for the ones not already known.
   *
   * By id from the repository, because that is the only query that answers
   * "this song" regardless of the list's sort, search or scroll position.
   */
  private async hydrate(): Promise<void> {
    const known = this._songsById();
    const missing = [...new Set(this.entryIds())].filter(
      (id) => !known.has(id),
    );
    if (missing.length === 0) {
      return;
    }
    const found = await Promise.all(missing.map((id) => this.songs.byId(id)));
    const next = new Map(known);
    for (const song of found) {
      if (song) {
        next.set(song.id, song);
      }
    }
    this._songsById.set(next);
  }

  // --- Transfer (Epic 7) -----------------------------------------------
  //
  // The same act the songbook list offers, on the book that is already open —
  // one dialog whose format row covers the renders *and* the Achordeon file.
  // **Off for the virtual All songs**, which has no record and therefore no
  // title page, author or order of its own to print.

  private readonly _isDownloadOpen = signal(false);
  private readonly _isBusy = signal(false);
  private readonly _progress = signal<DownloadProgress | null>(null);
  readonly isDownloadOpen = this._isDownloadOpen.asReadonly();
  readonly isBusy = this._isBusy.asReadonly();
  /** How far a running download has generated — the dialog's spinner and count. */
  readonly downloadProgress = this._progress.asReadonly();

  readonly isTransferable = computed(() => this._book() !== null);

  /** Whether the book fits in a link, or null while it is being measured — the
   * length is only knowable once the payload is built. */
  private readonly _shareLink = signal<string | null>(null);
  private readonly _isShareLinkReady = signal<boolean | null>(null);
  readonly isShareLinkReady = this._isShareLinkReady.asReadonly();

  openDownload(): void {
    if (!this.isTransferable()) return;
    this._isDownloadOpen.set(true);
    void this.prepareShareLink();
  }

  private async prepareShareLink(): Promise<void> {
    this._shareLink.set(null);
    this._isShareLinkReady.set(null);
    const id = this._id();
    const link = await this.shareLinks.build({ songbookIds: [id] });
    if (!this._isDownloadOpen() || this._id() !== id) return;
    this._shareLink.set(link.url);
    this._isShareLinkReady.set(link.isShareable);
  }

  /** Ignored mid-render — the dialog hosts the progress until the file is done. */
  cancelDownload(): void {
    if (this._isBusy()) return;
    this._isDownloadOpen.set(false);
    this._progress.set(null);
  }

  /**
   * Whichever shape the dialog was left on. The `json` branch is what the
   * Export button became: the book **and its songs**, which `ExportService`
   * adds — a book of references imports as a book of nothing without them.
   */
  async download(choice: SongbookPdfChoice): Promise<void> {
    if (!this.isTransferable()) {
      this.cancelDownload();
      return;
    }
    const { format } = choice;
    if (format === SHARE_LINK_FORMAT) {
      // Already built — it had to be, for the dialog to know whether to offer
      // it. Not remembered as a print choice, for the reason the data file is
      // not: taking a link once says nothing about paper.
      const url = this._shareLink();
      if (url !== null) await this.shareLinks.copy(url);
      this._isDownloadOpen.set(false);
      return;
    }
    if (format === DATA_FORMAT) {
      // Not remembered: the paper answers are a habit worth keeping, but
      // "I once took the data file" is not a preference about printing, and
      // saving it would open the next download on a dialog with no options.
      await this.busy(() =>
        this.exporter.export({ songbookIds: [this._id()] }),
      );
      this._isDownloadOpen.set(false);
      return;
    }
    if (format === CHORDPRO_FORMAT) {
      // The book's songs, in book order, for another app (plan Q50). Not
      // remembered either — it is not a statement about paper.
      await this.busy(() =>
        this.exporter.exportChordPro({ songbookIds: [this._id()] }),
      );
      this._isDownloadOpen.set(false);
      return;
    }
    // Only the paper is remembered here (#3); the book's structure is set in its
    // settings dialog, not on the way out the door.
    this.print.save(toDevicePrintOptions(choice));
    // The dialog stays open through the render for the spinner and count, then
    // closes when the file is saved.
    await this.busy(() =>
      this.downloads.downloadSongbook(
        this._id(),
        { ...choice, format },
        (done, total) => this._progress.set({ done, total }),
      ),
    );
    this._progress.set(null);
    this._isDownloadOpen.set(false);
  }

  private async busy(job: () => Promise<unknown>): Promise<void> {
    this._isBusy.set(true);
    try {
      await job();
    } finally {
      this._isBusy.set(false);
    }
  }

  // --- Preview (look before edit) — UX ▸ songbook -------------------------
  //
  // A magnifier on every song row opens its render in a dialog: you read a song
  // without leaving the builder, and step through to the editor only if you
  // decide to change it. The dialog's open song is a **query param** on this
  // screen (`?preview=`), not a private signal, precisely because it has to
  // survive the round trip to the editor and back — a transient sheet that must
  // be reopenable IS a place (contrast the settings dialog, which is not). The
  // page reads the param and hands it here; this fetches the song and renders it.

  /** The song whose render the dialog is showing, fetched fresh so a return from
   * the editor reflects the edit. Null when nothing is previewed. */
  private readonly _previewSong = signal<Song | null>(null);
  readonly previewSong = this._previewSong.asReadonly();

  /** Bumped per request so a slow fetch of a song you have already closed past
   * cannot land in the dialog after it. */
  private previewToken = 0;

  readonly previewName = computed(() => this._previewSong()?.name ?? '');

  /**
   * The previewed song's geometry — parsed and laid out here, the same one plan
   * the editor builds, but resolved through **this book's** scope of the cascade
   * (Global ← Songbook ← Song), because a song reads differently inside the book
   * it will be performed in (ADR-0006). Everything is synchronous once the song
   * is in hand: parse, respell, layout.
   */
  private readonly previewPlan = computed(() => {
    const song = this._previewSong();
    if (!song) {
      return undefined;
    }
    const settings = resolveSettings(
      this.settings.global(),
      this._book()?.settings,
      song.settings,
    );
    return this.renderer.layout(this.parser.parse(song.content), settings, {
      dark: this.ui.isSongDark(),
    });
  });

  /** Screen SVG — no inlined font bytes, exactly as the editor's live preview
   * (the face is CSS-loaded; a download asks for the other variant). */
  readonly previewSvg = computed(() => {
    const plan = this.previewPlan();
    return plan ? this.renderer.emit(plan) : '';
  });

  /** The page shape the dialog frames the render in — the song's own paper. */
  readonly previewAspect = computed(() => {
    const box = this.previewPlan()?.box;
    return box && box.height > 0 ? box.width / box.height : 210 / 297;
  });

  /** Open the preview of a **library** row — its id is already the song's. */
  openPreviewBySong(songId: string): void {
    this.setPreview(songId);
  }

  /** Open the preview of an **entry** slot — its key is a position, so the song
   * it holds is looked up before the param is set. */
  openPreviewBySlot(key: string): void {
    const songId = this.entryIds()[Number(key)];
    if (songId !== undefined) {
      this.setPreview(songId);
    }
  }

  closePreview(): void {
    this.setPreview(null);
  }

  /** Write the open song into the URL; `null` takes the dialog down. */
  private setPreview(songId: string | null): void {
    this.navigate({ preview: songId });
  }

  /**
   * Follow the URL's `?preview=` — fetch the song and show it, or clear it. The
   * page drives this from the param, so the dialog opens on a direct click and
   * reopens on a return from the editor by the very same path.
   */
  async syncPreview(songId: string | null): Promise<void> {
    const token = ++this.previewToken;
    if (!songId) {
      this._previewSong.set(null);
      return;
    }
    if (this._previewSong()?.id === songId) {
      return;
    }
    const song = await this.songs.byId(songId);
    // The URL may have moved on while the fetch was in flight; only the latest
    // request may write the dialog.
    if (token === this.previewToken) {
      this._previewSong.set(song ?? null);
    }
  }

  /**
   * Step from the preview into the editor, and **leave a trail home**.
   *
   * The book's whole view is captured first — the ticks and both scroll offsets,
   * which the URL does not carry — and the current URL, preview param and all, is
   * handed to `ReturnUrl`. The editor's Back and Escape both aim at that, so
   * closing the editor lands back on this screen with the dialog reopened and the
   * list exactly as it was left. The scroll comes from the page (only it can
   * measure the two virtualised lists), which is why it is a parameter.
   */
  editPreview(scroll: { libraryOffset: number; entryOffset: number }): void {
    const song = this._previewSong();
    if (!song) {
      return;
    }
    this.viewMemory.capture({
      bookId: this._id(),
      selectedIds: [...this.selection.ids()],
      selectedSlots: [...this.slotSelection.ids()],
      currentSlot: this._currentSlotKey(),
      libraryOffset: scroll.libraryOffset,
      entryOffset: scroll.entryOffset,
    });
    this.returnUrl.set(this.router.url);
    void this.router.navigate(['/songs', song.id, 'edit']);
  }

  /**
   * The scroll offsets to reapply after a return from the editor, or null. Held
   * rather than applied here because the lists have to draw their windows first
   * (see `restoreView`); the page reads this, scrolls both lists, and clears it.
   */
  private readonly _pendingScroll = signal<{
    library: number;
    entry: number;
  } | null>(null);
  readonly pendingScroll = this._pendingScroll.asReadonly();

  clearPendingScroll(): void {
    this._pendingScroll.set(null);
  }

  private navigate(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
