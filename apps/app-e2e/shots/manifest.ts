// The shots — what each docs screenshot pictures, and how to get the app there.
//
// Add a screenshot by adding an entry. Most are `view` shots: navigate, wait for
// the marker, and the harness screenshots the page (or the `clip` element). The
// odd one out is `song-render`, an `export` shot: the app renders a song to a PNG
// and hands it over as a download, which is the picture the docs want.
//
// `locales` and `themes` each default to both, so a shot is captured four ways
// unless it says otherwise. A shot opts out of one only when that copy would be
// redundant or wrong — the icon-only rail is English-only, since its bytes do
// not change with the language (the labels that do are tooltips, not in the
// picture), and `song-render` is light-only, because it is sheet music: the
// export is ink on paper whatever the app around it is wearing.

import { type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { demoSongId, demoSongLink } from './demo-song';
import {
  DOCS_LOBBY_PIN,
  type Locale,
  type Theme,
  type Viewport,
  firstRowId,
  seedPerformance,
  seededGoto,
} from './harness';

/** The other devices a shot can open — a lobby needs a second one. */
export interface Peers {
  /**
   * Another device in this shot: its own context, same locale and theme,
   * already on `route` with the starter library seeded.
   */
  readonly open: (route: string, viewport?: Viewport) => Promise<Page>;
}

interface Common {
  /** File stem: writes `screenshot-<name>.png`, plus `-dark` for that theme. */
  readonly name: string;
  /** Which UI languages to capture. Defaults to both. */
  readonly locales?: readonly Locale[];
  /** Which app themes to capture. Defaults to both. */
  readonly themes?: readonly Theme[];
  readonly viewport?: Viewport;
  readonly deviceScaleFactor?: number;
  /**
   * What this shot needs that the workspace does not start for it. `backend`
   * means a reachable Supabase; those shots are skipped without one rather
   * than failing the run.
   */
  readonly needs?: 'backend';
  /**
   * Drive the app to the moment of capture (navigate, open, seed extra).
   *
   * `locale` is the language this run is capturing, for the shots whose CONTENT
   * differs by it — the demo song is written per language, so its link is too.
   * Everything else gets its language from the context and never asks.
   */
  readonly arrange: (page: Page, peers: Peers, locale: Locale) => Promise<void>;
}

/** A screenshot of the page, or of the box around `clip` if given. */
interface ViewShot extends Common {
  readonly capture: {
    readonly mode: 'view';
    /** One selector, or several to clip around all of them. */
    readonly clip?: string | readonly string[];
    /** Room left around `clip`, in CSS pixels. Defaults to `DEFAULT_PAD`. */
    readonly pad?: number;
  };
  /** A selector that is present once the view is ready to be pictured. */
  readonly ready: string;
}

/** A PNG the app produces itself, captured from the download it triggers. */
interface ExportShot extends Common {
  readonly capture: {
    readonly mode: 'export';
    readonly act: (page: Page) => Promise<void>;
  };
}

export type Shot = ViewShot | ExportShot;

/** Narrows a shot to the screenshot kind (vs. the app-download kind). */
export const isView = (shot: Shot): shot is ViewShot =>
  shot.capture.mode === 'view';

/**
 * The Font library block of Settings, heading and Add button included.
 *
 * The section carries no testid, and the component tag alone would cut off both
 * the heading that says where this is and the sentence under it. `:has()` picks
 * the section the list is in without an attribute being added to the app for a
 * screenshot's sake.
 */
const FONT_LIBRARY = 'section:has(> app-font-list)';

/**
 * The `Print` block of the songbook settings dialog, its heading included.
 *
 * `app-songbook-print-fields` is `display: contents` — it has no box of its own,
 * so there is nothing there to clip to — and the heading above it is what says
 * which half of the dialog these rows are. The same `:has()` trick FONT_LIBRARY
 * plays, and for the same reason: no attribute is added to the app for a
 * screenshot's sake.
 */
const PRINT_FIELDS = 'section:has(> app-songbook-print-fields)';

/**
 * The `Application` block of Settings — theme, dark page, language, panel size
 * and statistics.
 *
 * That section holds no component of its own to name: every row in it is plain
 * markup on the page. So the same `:has()` trick FONT_LIBRARY and PRINT_FIELDS
 * play, aimed at the theme buttons instead — they are in this section and in no
 * other, so the selector is exact without an attribute being added to the app
 * for a screenshot's sake.
 */
const SETTINGS_APP = 'section:has([data-testid="theme-system"])';

/** The starter library's first real songbook — not the synthetic "All songs". */
const firstBookId = (page: Page) =>
  firstRowId(page, 'songbook-row', (id) => id !== 'all-songs');

/**
 * Import the demo song the way the reader does, and open its editor.
 *
 * Through the link and the preview, not seeded into the store: what these
 * pictures have to be true about is what the published link actually produces —
 * its content and, above all, its broken settings. Seeding the record would be a
 * second spelling of the same song, and the picture would go on looking right
 * long after the two disagreed.
 *
 * The link is built from `demo-song.ts`, the same recipe
 * `tools/gen-demo-song-link.mjs` writes into the tutorial — so the picture is of
 * the song the reader is handed, by construction rather than by a literal copied
 * from the page and left behind. One song per language: the broken settings the
 * steps talk about are shared, the words are the reader's own.
 *
 * The origin is the real one because `contextFor` puts the browser on
 * `DOCS_ORIGIN`, so Playwright opens the address the reader clicks, character
 * for character. A run with `DOCS_ORIGIN=''` shoots the dev server under its own
 * address, and this is the one shot family that would then leave it.
 *
 * The starter library is seeded first all the same, so the song lands in a
 * library that looks like somebody's rather than into an empty app.
 */
async function importDemoSong(page: Page, locale: Locale): Promise<void> {
  await seededGoto(page, 'songs');
  await page.goto(demoSongLink(locale));
  // The preview opens over whatever page the link landed on, already filled in;
  // confirming it is the reader's one gesture (`import-dialog.ts`).
  await page.getByTestId('import-confirm').click();
  await page.getByTestId('import-dialog').waitFor({ state: 'detached' });
  await page.goto(`songs/${demoSongId(locale)}/edit`);
}

/**
 * Put the caret inside the first chord bracket of the song in the open editor.
 *
 * ♯ and ♭ act on the ONE chord under the caret, so they are dead until there is
 * one (`caret().isInsideChord` — `song-editor.page.ts`), and a picture of the
 * transpose group with half of it greyed out teaches the reader that the buttons
 * do not work. There is nothing to click by selector: CodeMirror draws the source
 * as plain text with no chord element in it, so the bracket is found in the
 * document's own text nodes and clicked where it is actually painted.
 */
async function caretIntoChord(page: Page): Promise<void> {
  await page.locator('.cm-content').waitFor({ state: 'visible' });
  const point = await page.evaluate(() => {
    for (const line of Array.from(
      document.querySelectorAll('.cm-content .cm-line'),
    )) {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        // A bracket with a note behind it: `[Solo]` is a bracket the caret would
        // sit in just as happily, and the buttons would stay dead in it.
        const at = /\[[A-H]/.exec(node.textContent ?? '')?.index;
        if (at !== undefined) {
          const range = document.createRange();
          range.setStart(node, at + 1);
          range.setEnd(node, at + 2);
          const box = range.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        }
        node = walker.nextNode();
      }
    }
    return null;
  });
  if (!point) throw new Error('The open song has no chord bracket to click.');
  await page.mouse.click(point.x, point.y);
}

/**
 * Put a performance on a peer device and open its lobby, so the shot's own page
 * has one to join. Returns once the host is publishing: a viewer that joins
 * before that sees a lobby with no song in it, which is a picture of a bug.
 */
async function hostLobby(peers: Peers): Promise<Page> {
  const host = await peers.open('songbooks');
  const bookId = await firstBookId(host);
  await seedPerformance(host, { bookId, pin: DOCS_LOBBY_PIN });
  await host.goto(`stage/${bookId}`);
  await host.getByTestId('stage-render').waitFor({ state: 'visible' });
  return host;
}

export const SHOTS: readonly Shot[] = [
  // The showcase render: the app's own SVG→PNG export of a song, not a
  // screenshot of the screen. The starter song's content is itself translated,
  // so the render differs by locale — both are captured (the default).
  //
  // Light only: the export is the printable sheet, which the app renders on
  // paper regardless of its own theme. A `-dark` copy would be the same pixels
  // under a name that promises different ones.
  {
    name: 'song-render',
    themes: ['light'],
    arrange: (page) => seededGoto(page, 'songs'),
    capture: {
      mode: 'export',
      act: async (page) => {
        await page.getByTestId('songs-download').click();
        await page.getByTestId('download-png').click();
      },
    },
  },

  // The same modules on a phone: no rail there, the bar's menu button opens
  // them as a popup. Clipped to the popup and the button it opens from, with a
  // margin of the page around them.
  // The labels are words here, not icons, so both locales.
  {
    name: 'mobile-menu',
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      await page.getByTestId('module-switcher').click();
    },
    viewport: { width: 420, height: 860 },
    ready: '[data-testid="module-nav"]',
    capture: {
      mode: 'view',
      clip: ['[data-testid="module-nav"]', '[data-testid="module-switcher"]'],
    },
  },

  // The nav rail on its own. The rail fills the viewport and pins Settings to
  // the bottom (space-between), so on a tall screen there is a wide gap. We
  // measure the two icon groups and shrink the viewport to their combined
  // height, leaving almost no space between the modules and Settings. Width
  // stays wide to keep the desktop rail — a narrow viewport would switch the
  // shell to its mobile module-switcher. Icons do not localize (only tooltips
  // do), so the two locales are byte-identical — English only.
  {
    name: 'sidebar',
    locales: ['en'],
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      await page.getByTestId('rail').waitFor({ state: 'visible' });
      const height = await page.evaluate(() => {
        const groups = document.querySelectorAll('[data-testid="rail"] ul');
        return Math.ceil(
          Array.from(groups).reduce(
            (h, g) => h + g.getBoundingClientRect().height,
            0,
          ),
        );
      });
      const { width } = page.viewportSize() ?? { width: 1440 };
      await page.setViewportSize({ width, height });
    },
    ready: '[data-testid="rail"]',
    // No padding: the rail IS the picture, and a halo would just be a strip of
    // the page beside it (the viewport is already cut to the rail's height).
    capture: { mode: 'view', clip: '[data-testid="rail"]', pad: 0 },
  },

  // The download dialog, opened over the songs page — its format options are
  // localized, so both locales are captured.
  {
    name: 'download-dialog',
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      await page.getByTestId('song-row').first().waitFor({ state: 'visible' });
      await page.getByTestId('songs-download').click();
    },
    ready: '[data-testid="download-dialog"]',
    capture: { mode: 'view', clip: '[data-testid="download-dialog"]' },
  },

  // The other half of the same tutorial: the import dialog with something to
  // answer. The songs in the file that are already in the library, named one by
  // one, and the three things that can be done with them — the one screen in
  // this flow where a wrong click costs the reader a song, which is exactly the
  // kind of thing the media doctrine says to picture rather than describe.
  //
  // The collision is **earned, not staged**: the seeded library is exported
  // whole and handed straight back through the module's own Import input, so
  // every id in the file is an id the library already holds. Nothing is faked —
  // this is what importing the same file twice really looks like.
  //
  // Every row is ticked so the file carries the whole library. The dialog names
  // the first five and counts the rest (`NAMED_CONFLICTS`), so a full selection
  // pictures both the list and the "…and n more" line under it.
  {
    name: 'import-conflicts',
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      const boxes = page.locator('[data-testid^="select-"]');
      await boxes.first().waitFor({ state: 'visible' });
      const count = await boxes.count();
      for (let i = 0; i < count; i++) await boxes.nth(i).check();

      await page.getByTestId('songs-download').click();
      const waiting = page.waitForEvent('download', { timeout: 60_000 });
      await page.getByTestId('download-json').click();
      const file = await (await waiting).path();
      if (!file) throw new Error('The export produced no file.');

      // The picked-file path, minus the OS dialog Playwright cannot drive. The
      // Import button opens the Import dialog, whose first row holds the
      // Achordeon-file picker (`ImportDialog`).
      await page.getByTestId('songs-import').click();
      await page.getByTestId('import-achordeon-input').setInputFiles({
        name: 'achordeon-library.achordeon',
        mimeType: 'application/vnd.achordeon+json',
        buffer: readFileSync(file),
      });
      // Off whatever was clicked last: a hover-lit radio in a docs picture reads
      // as the answer already chosen.
      await page.mouse.move(20, 20);
    },
    ready: '[data-testid="import-conflicts"]',
    // `.panel`, not the dialog host: the host carries the scrim, and clipping it
    // pictures the whole dimmed library instead of the dialog on it. No padding
    // — the panel IS the picture, and a halo is a strip of dimmed song list with
    // every row cut off mid-word.
    capture: {
      mode: 'view',
      clip: '[data-testid="import-preview-dialog"] .panel',
      pad: 0,
    },
  },

  // Songs: the explorer with a song focused in the preview pane.
  {
    name: 'songs',
    arrange: (page) => seededGoto(page, 'songs'),
    ready: '[data-testid="song-render"] svg',
    capture: { mode: 'view' },
  },

  // The editor, opened on the first seeded song.
  {
    name: 'editor',
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      const id = await firstRowId(page, 'song-row');
      await page.goto(`songs/${id}/edit`);
    },
    ready: '[data-testid="song-render"] svg',
    capture: { mode: 'view' },
  },

  // The transpose group in the editor's bar — four buttons a reader has to find
  // before any of the rest of that tutorial can happen. The two badged notes move
  // the whole song; ♯ and ♭ move the one chord the caret is in, which is why the
  // shot puts it in one (`caretIntoChord`): shown greyed they read as broken, and
  // the step they illustrate is precisely that they wake up inside a chord.
  //
  // The bar, not the group alone: a halo around four buttons crops the insert
  // group beside them mid-glyph — the `songbook-reorder` lesson. The bar has its
  // own edges, and it also answers the question the reader actually has, which is
  // where in the editor these live.
  //
  // Both languages, though inside the clip there is not one translated word
  // today — the buttons are glyphs, their labels are tooltips, and the heading is
  // a starter song's fixed name. It is captured per locale all the same, so the
  // Czech tutorial points at `img/cs/` like every other picture on it and a label
  // that does arrive in the bar later is picked up without anyone remembering to
  // come back here.
  {
    name: 'editor-transpose',
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      const id = await firstRowId(page, 'song-row');
      await page.goto(`songs/${id}/edit`);
      await caretIntoChord(page);
    },
    // The buttons coming alive IS the arrange having worked: `chord-sharp` is
    // rendered disabled until the caret lands in a chord.
    ready: '[data-testid="chord-sharp"]:not([disabled])',
    capture: { mode: 'view', clip: '[data-testid="action-bar"]', pad: 12 },
  },

  // The demo song exactly as its link delivers it — the page the tutorial opens
  // on, and the one the reader is looking at while they read step 1: six columns
  // for five blocks, a border four text sizes deep, the words shoved into the
  // bottom-right corner and the title climbing the spine.
  //
  // Clipped to the paper, and paired with `song-fitted`, which is the same clip
  // of the same song after the walkthrough: two pictures of one page are only a
  // before and an after if nothing but the page changed between them.
  //
  // Both languages, and this is one of the few shots where that is a difference
  // in the CONTENT rather than in the chrome: the clip holds no app furniture at
  // all, only the song, and the song is written per language (`demo-song.ts`).
  // A Czech reader repairing an English page would be reading somebody else's.
  {
    name: 'song-broken',
    arrange: (page, _peers, locale) => importDemoSong(page, locale),
    ready: '[data-testid="song-render"] svg',
    capture: { mode: 'view', clip: '[data-testid="song-page"]', pad: 12 },
  },

  // The render settings, open where they are actually used, over the demo song
  // in the state the link left it. Full window and no clip, which is the entire
  // reason this shot exists: the dialog is `container` mode with no backdrop, so
  // pane B keeps drawing the song beside it, and a reader nudging a number is
  // looking at the answer in the same frame. Clipped to `.panel` it would be a
  // settings form like any other, and the one fact the tutorial is built on —
  // you tune it while watching it — is the one that would not be in the picture.
  //
  // It is also the picture of step 2's other claim: the rows this song sets for
  // itself carry values, and everything it leaves alone still reads `Inherited`.
  {
    name: 'song-settings',
    arrange: async (page, _peers, locale) => {
      await importDemoSong(page, locale);
      await page.getByTestId('editor-settings').click();
    },
    ready: '[data-testid="song-settings-dialog"]',
    capture: { mode: 'view' },
  },

  // The payoff: the same song after steps 3–9, one page anybody could play from.
  //
  // Driven through the panel's own controls rather than written into the record,
  // because the claim being made is that those gestures produce this page. Each
  // typed value is waited on by its `Reset`, which the panel draws only while the
  // song OWNS the setting (`row.isOverridden`) — so the wait is on the write
  // having landed, which is the same render pass that redraws pane B. Waiting on
  // the SVG alone would happily photograph the state before.
  //
  // The panel is left open and nothing is navigated to afterwards: the clip is
  // pane B, and the dialog sits over pane A.
  {
    name: 'song-fitted',
    arrange: async (page, _peers, locale) => {
      await importDemoSong(page, locale);
      await page.getByTestId('editor-settings').click();
      const landed = (key: string) =>
        page.getByTestId(`reset-${key}`).waitFor({ state: 'visible' });
      const type = async (key: string, value: string) => {
        const field = page.getByTestId(`input-${key}`);
        // Committed on change, so the value has to leave the field before it
        // reaches the renderer (`settings-panel.ts`).
        await field.fill(value);
        await field.blur();
        await landed(key);
      };
      const press = async (testid: string) => {
        await page.getByTestId(testid).click();
        // A choice row that arrived overridden keeps its Reset either way, so
        // the wait is on the button reading as pressed instead.
        await page
          .locator(`[data-testid="${testid}"][aria-pressed="true"]`)
          .waitFor({ state: 'visible' });
      };

      await page.getByTestId('select-aspectRatio').selectOption('16:9');
      await landed('aspectRatio');
      await type('columns', '2');
      await type('padding', '0.5');
      await press('contentX-center');
      await press('contentY-middle');
      await press('titlePosition-top');
      await type('blockGap', '1.2');
      await type('chordSize', '1.2');
    },
    ready: '[data-testid="song-render"] svg',
    capture: { mode: 'view', clip: '[data-testid="song-page"]', pad: 12 },
  },

  // Songbooks: the list of books.
  {
    name: 'songbooks',
    // "Listing the books over the title page of the selected one": with nothing
    // picked, pane B is an empty sheet. A click picks the first book and
    // previews it (the double click would open it).
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.getByTestId(`open-${bookId}`).click();
      await page.mouse.move(20, 20);
    },
    ready: '[data-testid="title-page"] svg',
    capture: { mode: 'view' },
  },

  // A single songbook opened, with its entries and preview.
  {
    name: 'songbook-detail',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const id = await firstBookId(page);
      await page.goto(`songbooks/${id}`);
    },
    ready: '[data-testid="songbook-detail"]',
    capture: { mode: 'view' },
  },

  // The book's reorder tools, live. The four buttons are dead until slots are
  // ticked, so the shot picks one first — a picture of a disabled toolbar would
  // teach the reader the wrong thing. Clipped: this is a step about four
  // buttons, not about the module around them.
  {
    name: 'songbook-reorder',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}`);
      const slotKey = await firstRowId(page, 'entry-row');
      await page.getByTestId(`select-${slotKey}`).click();
    },
    ready: '[data-testid="entry-tools"] button:not([disabled])',
    // The book's header strip, not the toolbar alone: a 24px halo around four
    // buttons only crops the neighbours mid-word. The strip has its own edges,
    // so nothing in the picture is cut, and the four buttons are shown where
    // they actually live — beside the book's name and its perform/download.
    capture: { mode: 'view', clip: '[data-testid="action-bar"]', pad: 12 },
  },

  // The song preview over the builder — the dialog a row's preview opens, with
  // its Edit. It reopens from the URL (`?preview=`), which is how this gets
  // there: the song id comes from the library, since an entry row's id is a
  // slot key and not a song's.
  {
    name: 'songbook-preview',
    arrange: async (page) => {
      await seededGoto(page, 'songs');
      const songId = await firstRowId(page, 'song-row');
      await page.goto('songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}?preview=${songId}`);
    },
    // The whole window on purpose: the step is "look at a song WITHOUT leaving
    // the list", and the dimmed builder behind the dialog is half of that
    // sentence. Clipped to the panel it would just be a render.
    ready: '[data-testid="song-preview-dialog"] svg',
    capture: { mode: 'view' },
  },

  // The book's own settings dialog — the songbook scope of the cascade, which
  // is what a tutorial step about restyling a whole book points at.
  {
    name: 'songbook-settings',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}`);
      await page.getByTestId('songbook-settings').click();
    },
    // Tall on purpose: the dialog scrolls at 900, and a picture of a settings
    // panel cut off mid-list teaches the reader that the list ends there.
    viewport: { width: 1280, height: 1500 },
    ready: '[data-testid="songbook-settings-dialog"]',
    capture: {
      mode: 'view',
      clip: '[data-testid="songbook-settings-dialog"] .panel',
    },
  },

  // The print half of that dialog on its own: what the book is MADE of — a title
  // page and its style, page numbers and where they sit, a contents list and
  // which side its numbers go. Six rows a print tutorial walks down in order,
  // where `songbook-settings` above is the whole dialog and shows this section
  // as three lines at the bottom of it.
  //
  // Every toggle is switched ON first, and that is the shot rather than a
  // preference: each one HIDES the row under it while it is off, so the default
  // book — summary off — pictures a style picker, a position picker, and a
  // checkbox with nothing beneath it. Three of the six rows would be missing
  // from a picture of all six.
  //
  // `check()` and not `click()`: the title page and the page numbers are on in a
  // book that has said nothing (`DEFAULT_SONGBOOK_PRINT`), and a click on a
  // ticked box switches it off.
  {
    name: 'songbook-print-fields',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}`);
      await page.getByTestId('songbook-settings').click();
      await page.getByTestId('pdf-title-page').check();
      await page.getByTestId('pdf-page-numbers').check();
      await page.getByTestId('pdf-summary').check();
      // Off the box it just ticked — a hover-lit control in a docs picture reads
      // as the one to press.
      await page.mouse.move(20, 20);
    },
    // Tall for the same reason `songbook-settings` is: the dialog scrolls at
    // 900, and this section is the last one in it.
    viewport: { width: 1280, height: 1500 },
    // The numbering row exists only while the summary is on, so waiting for it
    // is waiting for the last of the three toggles to have landed on the record.
    ready: '[data-testid="pdf-summary-number"]',
    capture: { mode: 'view', clip: PRINT_FIELDS, pad: 12 },
  },

  // The book as paper: the Songbooks list's pane B, holding every sheet the PDF
  // would — the title page, the contents, then the songs, each with its folio in
  // the corner the settings put it in. The step is "look before you print", and
  // this is the thing to look at.
  //
  // Zoomed out to three columns, which is the only way the picture makes the
  // point: at one page per screen it is a title page and nothing to compare it
  // with, and the sentence being illustrated is about a SEQUENCE — front matter
  // first, numbering starting at the first song.
  //
  // The summary is switched on for it. Off, the book is a title page and three
  // songs and the contents step has no picture anywhere on the page.
  //
  // Back to the list by the rail rather than by `goto`: the print structure was
  // just written from a dialog, and a full page load races the app's own write
  // on the way out (the `font-remove` lesson).
  {
    name: 'songbook-print-preview',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}`);
      await page.getByTestId('songbook-settings').click();
      await page.getByTestId('pdf-title-page').check();
      await page.getByTestId('pdf-summary').check();
      await page
        .getByTestId('pdf-summary-number')
        .waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.getByTestId('rail-songbooks').click();

      // A click picks a book and previews it; the double click is what opens it.
      await page.getByTestId(`open-${bookId}`).click();
      await page
        .locator('[data-testid="title-page"] svg')
        .waitFor({ state: 'visible' });

      // Zoom is a column count, and the magnifier reads the other way round:
      // "out" shows more, smaller pages. Twice → three across, which is the
      // whole five-sheet book in two rows.
      await page.getByTestId('preview-zoom-out').click();
      await page.getByTestId('preview-zoom-out').click();
      // Every song sheet inked. The pane draws lazily — a frame near the
      // viewport is a spinner until its SVG arrives — so the last of the three
      // songs having one is the book being finished rather than caught drawing.
      await page
        .locator('[data-testid="song-page"] svg')
        .nth(2)
        .waitFor({ state: 'visible' });
      await page.mouse.move(20, 20);
    },
    // Short on purpose. The desk fits its pages to its own height as well as to
    // the column width, so at the default 900 the five sheets sit in the top
    // two-thirds of the pane and the bottom third is bare desk — a third of a
    // docs picture spent on grey. This is the height at which two rows of three
    // fill it.
    viewport: { width: 1440, height: 780 },
    ready: '[data-testid="summary-page"] svg',
    // The pane, bar included: the zoom that produced this view and the "1–5 / 5"
    // readout are half of what the step is telling the reader to do. No padding —
    // the pane has its own edges, and 24px of halo is a strip of the songbook
    // list beside it with every row cut off mid-word.
    capture: { mode: 'view', clip: 'app-songbook-preview', pad: 0 },
  },

  // The songbook download dialog: the format that decides everything under it,
  // and — for a PDF — the paper. It is the last screen of the tutorial and the
  // only one the book's own settings do not reach: the structure travels with
  // the book, the paper stays on this device.
  //
  // Opened on a real book rather than All songs, so the format row offers the
  // link (All songs is the whole library and never fits in one).
  {
    name: 'songbook-download-dialog',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}`);
      await page.getByTestId('songbook-detail-download').click();
      // Whether the book fits in a link is only knowable once the payload has
      // been built, and until it is, `Link` is greyed and a "too big" line may
      // yet appear under the row. Waiting for the answer is what keeps the
      // picture from depending on how fast the machine was.
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLOptionElement>(
            '[data-testid="songbook-format"] option[value="share-link"]',
          )?.disabled === false,
      );
    },
    ready: '[data-testid="pdf-margin"]',
    // `.panel`, not the dialog host: the host carries the scrim, and clipping it
    // pictures the whole dimmed book behind it. No padding, because the panel IS
    // the picture — a halo is a strip of dimmed page with its labels cut in half.
    capture: {
      mode: 'view',
      clip: '[data-testid="songbook-download-dialog"] .panel',
      pad: 0,
    },
  },

  // Stage: the picker that lists what can be performed.
  {
    name: 'stage',
    arrange: (page) => seededGoto(page, 'stage'),
    ready: '[data-testid="stage-list"]',
    capture: { mode: 'view' },
  },

  // A performance, whole: the song filling the screen with the performing bar
  // over it. Full window and no clip, because the picture IS the layout — one
  // song, one bar, nothing else — and three steps of the tutorial read off it
  // at once: Prev/Next sit in the middle of that bar, the page under it is the
  // surface a swipe is made on, and it is the "before" the fullscreen step
  // takes the chrome away from.
  //
  // Desktop, deliberately: above `--bp-compact` (1200px) the perform page draws
  // its own top bar with every control in the open, which is the row the steps
  // name one by one. Below it there is no feature bar at all and the same
  // controls live in the shell's bottom `StageBar`, four thumb targets and a ⋯.
  //
  // The **second** song of the three, and seeded rather than clicked to. At the
  // first, Prev is disabled, and a docs picture of a greyed-out control teaches
  // the reader that the button does not work (the `songbook-reorder` lesson);
  // seeding also leaves the pointer off the bar, where a pressed Next would
  // photograph hover-lit. `StageSession` reads the record at construction, so
  // the route is loaded fresh afterwards.
  //
  // Both languages. The bar is glyphs and a starter book's fixed name, and the
  // page under it is a starter song's fixed text (`seed.ts`), so the two copies
  // are the same pixels today; the Czech one exists so that page's images all
  // come from `img/cs/`, and so a bar that grows a word is captured in both.
  {
    name: 'stage-perform',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await seedPerformance(page, { bookId, index: 1 });
      await page.goto(`stage/${bookId}`);
    },
    ready: '[data-testid="stage-render"] svg',
    capture: { mode: 'view' },
  },

  // The song list over the performance: how you leave the running order without
  // leaving the song. Its own search, the set numbered, and the song being
  // played marked in it — which is why the shot stands on the middle song
  // rather than the first, where "current" and "top of the list" are the same
  // row and the mark says nothing.
  //
  // Clipped to the panel: it is a strip down one side of a page that is already
  // pictured whole by `stage-perform` above, and a second full window would be
  // that shot again with a list on it.
  //
  // Shorter than the default: the panel is full height whatever is in it, so at
  // 900 a three-song set is a quarter of list and the rest bare panel.
  {
    name: 'stage-summary',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await seedPerformance(page, { bookId, index: 1 });
      await page.goto(`stage/${bookId}`);
      await page.getByTestId('stage-render').waitFor({ state: 'visible' });
      await page.getByTestId('stage-summary').click();
      // Off the control it just pressed — a hover-lit button in a docs picture
      // reads as the one to press, and this one is outside the clip anyway.
      await page.mouse.move(20, 20);
    },
    viewport: { width: 1440, height: 300 },
    ready: '[data-testid="stage-summary-list"]',
    capture: {
      mode: 'view',
      clip: '[data-testid="stage-summary-panel"]',
      pad: 12,
    },
  },

  // The other transpose: a performance shifted while it plays. Full window on
  // purpose — the offset on the bar means nothing without the song it is acting
  // on underneath it, and the whole point of this half is that the page moved
  // while the stored song did not.
  //
  // Stepped twice, because the control pictures itself at rest as a `0` between
  // two arrows: an offset of 0 is a picture of the feature not being used. The
  // readout wakes up off zero (it is the reset button, dead at the written key),
  // so waiting for it to become pressable is waiting for the shift to have
  // landed — the same trick `song-fitted` plays with its Resets.
  //
  // Desktop, so the stepper is on the bar in the open. The phone puts it behind
  // ⋯ in a sheet, which is already pictured — from the viewer's side, on a phone
  // — by `audience-transpose`.
  //
  // Both languages, for the reason `stage-perform` gives: a performance is a
  // starter song on a starter book, both fixed text (`seed.ts`), so the copies
  // match today — and the Czech page keeps its images in one place.
  {
    name: 'stage-transpose',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`stage/${bookId}`);
      await page.getByTestId('stage-render').waitFor({ state: 'visible' });
      await page.getByTestId('transpose-up').click();
      await page.getByTestId('transpose-up').click();
      await page
        .locator('[data-testid="transpose-value"]:not([disabled])')
        .waitFor({ state: 'visible' });
      // Off the button it just pressed: the pointer stays where it clicked, and
      // a hover-lit control in a docs picture reads as the one to press — the
      // same thing `settle` drops focus for.
      await page.mouse.move(720, 600);
    },
    ready: '[data-testid="stage-render"] svg',
    capture: { mode: 'view' },
  },

  // Settings: anchored on the page host, which renders signed in or out.
  {
    name: 'settings',
    arrange: (page) => seededGoto(page, 'settings'),
    ready: 'app-settings-page',
    capture: { mode: 'view' },
  },

  // The Application block of Settings on its own — theme, dark page, language,
  // panel size and the statistics switch. The whole-page `settings` shot above
  // has this section in it, but at a third of the size and below the account
  // half; the step that says "find these" wants the block filling the frame.
  //
  // Clipped by what the section CONTAINS rather than by a tag or an attribute:
  // this section holds no component of its own (it is plain rows), so the
  // FONT_LIBRARY `:has()` trick is played on the theme buttons instead. They
  // exist nowhere else on the page, so the selector is exact — and no attribute
  // is added to the app for a screenshot's sake.
  {
    name: 'settings-app',
    arrange: async (page) => {
      await seededGoto(page, 'settings');
      await page.locator(SETTINGS_APP).scrollIntoViewIfNeeded();
    },
    ready: '[data-testid="theme-system"]',
    capture: { mode: 'view', clip: SETTINGS_APP, pad: 12 },
  },

  // The sign-in dialog. Everything an account gets you is prose in the tutorial
  // — a signed-in Settings cannot be pictured, since the shot harness has no
  // account and mocking one would picture a fiction — but the door itself is
  // real signed out, and it is the one control the step tells the reader to
  // press. Both ways in are in it: the email/password form, and the way back
  // from a password nobody remembers.
  {
    name: 'login-dialog',
    arrange: async (page) => {
      await seededGoto(page, 'settings');
      await page.getByTestId('open-login').click();
      // Off the button it just pressed: a hover-lit control in a docs picture
      // reads as the one to press next.
      await page.mouse.move(20, 20);
    },
    ready: '[data-testid="login-dialog"]',
    // `.panel`, not the dialog host: the host carries the scrim, so clipping it
    // pictures the whole dimmed settings page. No padding — the panel IS the
    // picture.
    capture: {
      mode: 'view',
      clip: '[data-testid="login-dialog"] .panel',
      pad: 0,
    },
  },

  // The one irreversible button in the whole tutorial: a backup that has been
  // handed to the app, and the two things it can be made to do. Both are
  // described in full before either can be pressed, which is the fact the step
  // is about — so the picture has to carry the sentences, not just the buttons.
  //
  // The file is **earned, not staged**: the library is backed up through the
  // real Back-up button and the bytes that come out are fed straight back to the
  // restore input, the way the file picker would. So this is a genuine Achordeon
  // backup of a real library, not a fixture that could drift from the format.
  //
  // `restore-input` rather than the Restore button, for the same reason
  // `import-conflicts` uses `songs-import-input`: the button only opens the OS
  // file picker, which Playwright cannot drive.
  {
    name: 'restore-dialog',
    arrange: async (page) => {
      await seededGoto(page, 'settings');
      const waiting = page.waitForEvent('download', { timeout: 60_000 });
      await page.getByTestId('backup').click();
      const file = await (await waiting).path();
      if (!file) throw new Error('The backup produced no file.');

      await page.getByTestId('restore-input').setInputFiles({
        name: 'achordeon-backup.json',
        mimeType: 'application/json',
        buffer: readFileSync(file),
      });
      await page.mouse.move(20, 20);
    },
    ready: '[data-testid="restore-dialog"]',
    // No padding, and `.panel` — the same reasoning as the dialogs above.
    capture: {
      mode: 'view',
      clip: '[data-testid="restore-dialog"] .panel',
      pad: 0,
    },
  },

  // The font library, with the built-in shelf opened. Shut it is one grey line
  // saying "4 fonts built into the app", which pictures a disclosure rather than
  // a library — open, the same shot carries the four families drawn in their own
  // letters AND the "n of 4 styles" line under each, which is the fact the whole
  // tutorial turns on. The section, not `app-font-list`: the heading and the
  // sentence about a font staying on this device are what say where in Settings
  // this is, and the Add button is the next thing the reader presses.
  {
    name: 'font-library',
    arrange: async (page) => {
      await seededGoto(page, 'settings');
      await page.getByTestId('font-built-in').click();
      await page.locator(FONT_LIBRARY).scrollIntoViewIfNeeded();
      // Off the summary it just clicked: a lit hover in a docs picture reads as
      // the control to press, and here that is the Add button below it.
      await page.mouse.move(20, 20);
    },
    // A bundled row, which exists only once the disclosure is open — waiting for
    // the list itself would photograph it still folded.
    ready: '[data-testid="font-roboto-mono"]',
    capture: { mode: 'view', clip: FONT_LIBRARY, pad: 12 },
  },

  // The add dialog with a search answered, which is the state the step is about:
  // the three ways in are all on screen, and the results underneath the field
  // show what a result actually promises. `crimson` is the query because its two
  // answers are one of each kind — Crimson Text installs as four static files
  // ("4 of 4 styles"), Crimson Pro ships as two variable ones and says so. Both
  // sentences the tutorial explains, in one picture, before anything is fetched.
  {
    name: 'add-font-dialog',
    arrange: async (page) => {
      await seededGoto(page, 'settings');
      await page.getByTestId('font-add').click();
      await page.getByTestId('add-font-search').fill('crimson');
    },
    ready: '[data-testid="add-font-results"]',
    // `.panel`, not the dialog host: the host carries the scrim, and clipping it
    // pictures the whole dimmed settings page instead of the dialog on it. And
    // no padding, because the panel IS the picture — a halo around it is a strip
    // of dimmed settings page with every label in it cut off mid-word.
    capture: {
      mode: 'view',
      clip: '[data-testid="add-font-dialog"] .panel',
      pad: 0,
    },
  },

  // What removing a font costs, in the app's own words. The count is the whole
  // picture, so the shot has to earn one: it installs a family, sets a song and
  // a book in it, and only then asks to remove it — with nothing set in it the
  // dialog says "Nothing is set in …", which is the one sentence this step is
  // not about.
  //
  // The family is fetched from jsDelivr, the only shot that reaches a third
  // party. Courier Prime because the repo ships it as four static files, so the
  // library row behind the dialog reads "4 of 4 styles" rather than needing the
  // variable-font caveat explained twice.
  //
  // The id is read back off the row rather than spelled here: it is slugged from
  // the family name inside the file (`customFontId`), which is the file's
  // property and not the search result's.
  {
    name: 'font-remove',
    arrange: async (page) => {
      await seededGoto(page, 'settings');
      await page.getByTestId('font-add').click();
      await page.getByTestId('add-font-search').fill('courier prime');
      await page.getByTestId('add-font-result-courierprime').click();

      const remove = page.locator('[data-testid^="remove-custom:"]').first();
      await remove.waitFor({ state: 'visible', timeout: 60_000 });
      const fontId = (await remove.getAttribute('data-testid'))?.slice(
        'remove-'.length,
      );
      if (!fontId) throw new Error('The added font row carries no id.');

      // One song and one book, so the count reads "2 of your songs and
      // songbooks" — the plural the sentence is written for, and the two scopes
      // the step before this one is about.
      //
      // Every hop out of a module is a click on the rail rather than a `goto`.
      // The editor's autosave is debounced (`SAVE_DEBOUNCE_MS`) and flushed when
      // the component is destroyed; a full page load destroys the whole document
      // instead, and the write it fires on the way out races the unload. Routing
      // inside the app leaves the page alive to finish it.
      await page.goto('songs');
      const songId = await firstRowId(page, 'song-row');
      await page.goto(`songs/${songId}/edit`);
      await page.getByTestId('editor-settings').click();
      await page.getByTestId('select-bodyFont').selectOption(fontId);
      // The Reset badge exists only while the song OWNS the setting, so waiting
      // for it is waiting for the change to have landed in the record.
      await page.getByTestId('reset-bodyFont').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.getByTestId('rail-songbooks').click();

      const bookId = await firstBookId(page);
      await page.goto(`songbooks/${bookId}`);
      await page.getByTestId('songbook-settings').click();
      await page.getByTestId('select-bodyFont').selectOption(fontId);
      await page.getByTestId('reset-bodyFont').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');

      await page.getByTestId('rail-settings').click();
      await page.getByTestId(`remove-${fontId}`).click();
    },
    ready: '[data-testid="font-remove-dialog"]',
    // No padding, for the same reason as the add dialog above.
    capture: {
      mode: 'view',
      clip: '[data-testid="font-remove-dialog"] .panel',
      pad: 0,
    },
  },

  // The audience dialog one step BEFORE the lobby: the sentence explaining what
  // sharing does, the Premium marker on the button, and the button itself. The
  // live lobby (`stage-lobby`) is the same dialog with everything already
  // decided, so it cannot answer "what do I press, and what will it cost me" —
  // that question only has a picture here. No lobby is created, so no backend is
  // touched: the shot stops at `create`, the state the dialog opens in.
  {
    name: 'stage-audience-create',
    arrange: async (page) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await page.goto(`stage/${bookId}`);
      await page.getByTestId('stage-render').waitFor({ state: 'visible' });
      await page.getByTestId('stage-audience').click();
    },
    ready: '[data-testid="stage-create-lobby"]',
    // `.panel`, not the dialog host: the host carries the scrim, and clipping it
    // pictures the whole dimmed performance instead of the dialog on it.
    capture: {
      mode: 'view',
      clip: '[data-testid="stage-audience-dialog"] .panel',
    },
  },

  // The viewer's front door: the PIN prompt on a bare `/audience`. The other
  // audience pictures all start after a join, so this is the only one that shows
  // the field the reader is being told to type into — and the hint that a QR
  // code is the other way in. Free and lobby-less: the prompt is what the module
  // renders with no PIN, so nothing has to be hosted for it.
  //
  // The PIN is typed in rather than left blank, for two reasons: an empty field
  // greys Join out, and a docs picture of a dead primary button reads as a
  // broken screen; and it is `DOCS_LOBBY_PIN`, so the five characters here are
  // the same five the lobby picture shows the performer holding up.
  {
    name: 'audience-join',
    arrange: async (page) => {
      await seededGoto(page, 'audience');
      await page.getByTestId('audience-pin-input').fill(DOCS_LOBBY_PIN);
    },
    ready: '[data-testid="audience-join"]',
    // Clipped to the form: the rest of the route is an empty page, and a
    // full-window shot would be a 320px card adrift in it.
    capture: { mode: 'view', clip: '[data-testid="audience-join"]' },
  },

  // ---------------------------------------------------------------------------
  // Lobby shots. Two devices each, and a Supabase to carry the song between
  // them — `needs: 'backend'`, so a run without one skips these four and takes
  // everything else.
  //
  // Hosting needs no account: `lobby_publish` and `lobby_end` are granted to
  // `anon` (supabase/migrations/20260724000000_lobbies.sql), and the PIN is
  // allocated on the device. So the whole set works signed out, against local
  // `supabase start` or a deployed project — whichever the app's own config
  // names, or whatever `SUPABASE_URL` overrides it with.
  //
  // The PIN is seeded rather than pressed for (`DOCS_LOBBY_PIN`): a real one is
  // five random characters, and a docs picture of a lobby has to show the same
  // PIN as the picture beside it.
  // ---------------------------------------------------------------------------

  // The performer's lobby, live: PIN, link, QR, and a count that says somebody
  // is actually there. The count is why this shot has a viewer at all — a lobby
  // pictured with nobody on it is a lobby that looks like it failed.
  {
    name: 'stage-lobby',
    needs: 'backend',
    arrange: async (page, peers) => {
      await seededGoto(page, 'songbooks');
      const bookId = await firstBookId(page);
      await seedPerformance(page, { bookId, pin: DOCS_LOBBY_PIN });
      await page.goto(`stage/${bookId}`);
      await page.getByTestId('stage-render').waitFor({ state: 'visible' });
      await page.getByTestId('stage-audience').click();

      // The viewer joins after the host is publishing, so it lands on a song
      // rather than on an empty lobby it would have to be told about later.
      const viewer = await peers.open(`audience/${DOCS_LOBBY_PIN}`);
      await viewer
        .getByTestId('audience-render')
        .waitFor({ state: 'visible', timeout: 30_000 });

      // Presence, not the join: the count is what the picture is for.
      await page
        .getByTestId('stage-lobby-count')
        .filter({ hasText: /[1-9]/ })
        .waitFor({ state: 'visible', timeout: 30_000 });
    },
    // Tall: PIN, count, link and QR are a four-row list, and a QR cut in half
    // is a QR nobody can scan out of the docs.
    viewport: { width: 1280, height: 1400 },
    ready: '[data-testid="stage-lobby-qr"]',
    capture: {
      mode: 'view',
      clip: '[data-testid="stage-audience-dialog"] .panel',
    },
  },

  // The viewer's screen, following the performance. A phone, because that is
  // what an audience holds — and because the narrow layout is the one that puts
  // the viewer's controls in the bottom bar.
  {
    name: 'audience-following',
    needs: 'backend',
    arrange: async (page, peers) => {
      await hostLobby(peers);
      await page.goto(`audience/${DOCS_LOBBY_PIN}`);
    },
    viewport: { width: 420, height: 860 },
    ready: '[data-testid="audience-render"] svg',
    capture: { mode: 'view' },
  },

  // The set list as the audience gets it: the same book, read-only, with its
  // own search. It travels once on join, which is why a viewer can open it
  // without asking the performer for anything.
  {
    name: 'audience-summary',
    needs: 'backend',
    arrange: async (page, peers) => {
      await hostLobby(peers);
      await page.goto(`audience/${DOCS_LOBBY_PIN}`);
      await page.getByTestId('audience-render').waitFor({ state: 'visible' });
      await page.getByTestId('audience-summary').click();
    },
    viewport: { width: 420, height: 860 },
    ready: '[data-testid="audience-summary-list"]',
    capture: { mode: 'view' },
  },

  // A viewer transposing their own screen. Full window on purpose: the step is
  // that the chords behind the sheet moved and the performer's did not, which
  // is a sentence about two things being in one picture.
  {
    name: 'audience-transpose',
    needs: 'backend',
    arrange: async (page, peers) => {
      await hostLobby(peers);
      await page.goto(`audience/${DOCS_LOBBY_PIN}`);
      await page.getByTestId('audience-render').waitFor({ state: 'visible' });
      // On a phone the bar carries fullscreen, the song list and a More menu —
      // transpose is inside it. Which is itself worth picturing: the reader has
      // to open that menu to find this at all.
      await page.getByTestId('audience-menu').click();
      await page.getByTestId('audience-transpose').click();
      await page.getByTestId('transpose-up').click();
    },
    viewport: { width: 420, height: 860 },
    ready: '[data-testid="audience-transpose-sheet"]',
    capture: { mode: 'view' },
  },
];
