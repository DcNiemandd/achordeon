// File in / file out — Epic 7
// Spec: PRD-INFRASTRUCTURE.md §8 (Export / Import / Download all end in a file)
//
// The browser's two file gestures, in one place because they are the only lines
// in the transfer layer that touch the DOM. Everything above them deals in
// blobs and strings, which is what makes an export testable without a browser.

/**
 * The Achordeon file's registered type.
 *
 * The vendor tree is the right space for an unregistered vendor format, and the
 * `+json` suffix means anything that has never heard of Achordeon can still tell
 * the bytes are parseable JSON. Registering plain `application/json` instead
 * would put our file handler in competition with every JSON reader installed, and
 * which one wins a double-click would stop being our decision.
 */
export const ACHORDEON_MIME = 'application/vnd.achordeon+json';

/** The extension that goes with it. `.json` is still accepted on the way in —
 * every file already exported is one — but this is what Export writes. */
export const ACHORDEON_EXTENSION = '.achordeon';

/** A ChordPro file — what other chord apps read (plan Q51). */
export const CHORDPRO_EXTENSION = '.cho';

/** Guess at the picker's file-type hint from the extension. */
function mimeFor(filename: string, given: string): string {
  if (given) return given;
  const ext = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  return (
    {
      [ACHORDEON_EXTENSION]: ACHORDEON_MIME,
      [CHORDPRO_EXTENSION]: 'text/plain',
      '.json': 'application/json',
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.zip': 'application/zip',
    }[ext] ?? 'application/octet-stream'
  );
}

/**
 * Save `data` under `filename` — **letting the browser ask where**, if it can.
 *
 * `showSaveFilePicker` (Chromium) opens the OS save dialog, so a "choose the
 * folder" preference is honoured and the file lands where the user put it rather
 * than in a Downloads folder they then have to go and find. Where the API is
 * absent (Firefox, Safari) or the user dismisses the picker, it falls back to
 * the anchor download, which respects the browser's own "always ask" setting if
 * one is set.
 *
 * Async now, because the picker is: the caller awaits a real save. A dismissed
 * picker resolves quietly — cancelling a save is not an error.
 */
export async function saveFile(
  data: Blob | string,
  filename: string,
  mime = '',
): Promise<void> {
  const type = mimeFor(filename, mime);
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;

  const picker = (
    window as unknown as {
      showSaveFilePicker?: (options: {
        suggestedName: string;
        types: { description: string; accept: Record<string, string[]> }[];
      }) => Promise<{
        createWritable: () => Promise<{
          write: (data: Blob) => Promise<void>;
          close: () => Promise<void>;
        }>;
      }>;
    }
  ).showSaveFilePicker;

  if (picker) {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [
          {
            description: filename.slice(filename.lastIndexOf('.') + 1),
            accept: { [type]: [extensionOf(filename)] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (error) {
      // The user closed the picker: that is a cancelled save, not a failure, and
      // must not then fire an anchor download they did not ask for. Anything
      // else (a permission fault, an unsupported context) falls through to the
      // anchor, which always works.
      if ((error as DOMException)?.name === 'AbortError') return;
    }
  }

  // The service worker first, where one is running: it can hand the bytes back
  // as a real HTTP attachment, which is the only form of "this is a file" no
  // browser argues with (see below). Falls through to the anchor when there is
  // no worker — the first load after an install, a dev build, a test.
  if (!isWebKit() && (await downloadViaWorker(blob, filename))) return;

  downloadViaAnchor(blob, filename);
}

/**
 * Safari, and every browser on an iPhone or iPad (all of them are WebKit there).
 *
 * **WebKit must not take the worker route.** When a navigation turns into a
 * download, WebKit fetches the URL a second time for the download itself, and
 * that second fetch goes to the network, past the service worker. No server has
 * `__download/`, so the host's fallback answers with the app's index.html and
 * Safari saves *that*: the reported "the PDF downloaded an HTML page" on an iPad.
 * The anchor, which the worker route exists to avoid in Firefox, is what WebKit
 * gets right: it saves a `blob:` URL with `download` as a file.
 *
 * By user agent, because the behaviour is the engine's and no feature test can
 * see it. iPadOS Safari calls itself a Mac, which still reads as WebKit here.
 */
function isWebKit(): boolean {
  const ua = globalThis.navigator?.userAgent ?? '';
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|Android/.test(ua);
}

/** What the worker listens for, and how long the page waits for its answer
 * before giving up and doing it the old way. */
const DOWNLOAD_MESSAGE = 'achordeon:download';
const WORKER_TIMEOUT = 2_000;

/**
 * Save through the service worker: hand it the blob, get back a same-origin URL
 * that answers with `Content-Disposition: attachment`, and click that.
 *
 * **This is what fixes the PDF on Firefox for Android.** An anchor pointed at a
 * `blob:` URL asks the browser to save something it is also perfectly capable of
 * opening, and Firefox — in an installed PWA, where the octet-stream retype
 * below is not enough to settle the argument either — opens it: the download
 * attribute loses, the URL is navigated to, and a window with no tab strip has
 * nowhere to put the result but a blank screen. A PNG survives that (nothing
 * wants to render a PNG out from under you); a PDF does not.
 *
 * An HTTP response saying `attachment` is not ambiguous in the same way. It is
 * the header the whole download stack, Android's own download manager included,
 * exists to obey.
 *
 * Returns false rather than throwing when there is no worker, when the worker is
 * an older version that does not know this message, or when it does not answer
 * in time — every one of which is a reason to try the anchor, not to fail.
 */
async function downloadViaWorker(
  blob: Blob,
  filename: string,
): Promise<boolean> {
  const worker = globalThis.navigator?.serviceWorker?.controller;
  if (!worker) return false;

  const path = await new Promise<string | null>((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), WORKER_TIMEOUT);
    channel.port1.onmessage = (
      event: MessageEvent<{ path?: string | null }>,
    ) => {
      clearTimeout(timer);
      resolve(event.data?.path ?? null);
    };
    try {
      // The blob is transferred by structured clone, not read here: the bytes
      // never touch the main thread again after this line.
      worker.postMessage({ type: DOWNLOAD_MESSAGE, blob, filename }, [
        channel.port2,
      ]);
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });

  if (!path) return false;
  loadInFrame(path);
  return true;
}

/**
 * Ask for the worker's URL **from a hidden iframe**, rather than by clicking a
 * link that points at it.
 *
 * This is the other half of the Firefox fix, and without it the worker route is
 * dead code there. An anchor carrying `download` is not an ordinary request: the
 * browser hands it to its own download machinery, which in Firefox sits outside
 * the page's service worker. The fetch handler never sees it, the request goes to
 * the server, and `__download/` exists on no server — so the click that was
 * supposed to save a PDF fetched a 404 instead. (Chromium routes the same click
 * through the worker, which is why the route tested fine there.)
 *
 * A plain navigation *is* intercepted, in every browser that has a worker at all.
 * So the frame simply navigates, the worker answers with the attachment, and the
 * browser does what an attachment always makes it do — download it, leaving the
 * frame blank and the app it is parked in untouched. It is the same shape
 * StreamSaver has used to save from a worker for years.
 *
 * A frame rather than `location.href` because a top-level navigation puts the
 * whole app on the line for a route that might miss; and it is left in the page
 * afterwards, because the download is finished off the frame that started it and
 * removing it too early cancels the save.
 */
function loadInFrame(path: string): void {
  const frame = document.createElement('iframe');
  frame.src = path;
  frame.style.display = 'none';
  document.body.append(frame);
  setTimeout(() => frame.remove(), 60_000);
}

/** `.pdf`, `.json` … — the extension including the dot, or empty. */
function extensionOf(filename: string): string {
  const at = filename.lastIndexOf('.');
  return at < 0 ? '' : filename.slice(at);
}

/**
 * Types a browser would rather **render than save**.
 *
 * A blob handed over as `application/pdf` is not treated as a file by Firefox:
 * it is a document for the built-in viewer, and the viewer wins over the
 * anchor's `download` attribute. On a desktop that is merely wrong — the PDF
 * opens in a tab instead of saving. In an installed PWA there is no tab and, on
 * Android, no viewer either, so the click lands nowhere at all: the reported
 * "the app cannot download a PDF", while the PNG and the JSON beside it saved
 * fine, because nothing wants to render *those* out from under you.
 */
const VIEWER_TYPES = new Set(['application/pdf']);

/** The same bytes, retyped so no browser mistakes the file for a document it
 * ought to open. The parts are references, not copies — a re-wrap costs a
 * handle, not a second megabyte. */
function asDownloadable(blob: Blob): Blob {
  if (!VIEWER_TYPES.has(blob.type)) return blob;
  return new Blob([blob], { type: 'application/octet-stream' });
}

/**
 * The classic download: an `<a download>` clicked. The browser's own "ask where
 * to save" setting still applies if the user has turned it on.
 *
 * **The link is put in the document first.** Firefox only honours `download` on
 * an anchor that is actually in the page — a detached one is navigated to
 * instead, and a `blob:` navigation in an installed PWA opens a bare tab the
 * browser then has nothing to render into. Chromium never needed it, which is
 * why it went unnoticed.
 *
 * **And it is left there for a turn of the loop**, rather than removed in the
 * `finally`. The click starts a download the browser finishes asynchronously,
 * off the element it started from; pulling the anchor out from under it in the
 * same task is a race that Chromium wins and Firefox does not.
 */
function downloadViaAnchor(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(asDownloadable(blob));
  clickDownload(url, filename);
  // Not synchronous with the click: revoking immediately kills the download in
  // Firefox, which reads the URL on a later turn of the event loop.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The click itself: the blob URL's way in, and the last resort wherever no
 * worker is running to serve the bytes as an attachment. */
function clickDownload(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  // In the layout but not of it: a moment of an invisible anchor at the end of
  // the body must not move anything the user is looking at.
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  setTimeout(() => link.remove());
}

/** Read a picked file as text (the Export JSON path). */
export function readTextFile(file: Blob): Promise<string> {
  return file.text();
}

/**
 * A filename component from a user-authored name.
 *
 * Deliberately aggressive: a song may be called `AC/DC — Back in Black?` and
 * every one of those characters is either a path separator or illegal on some
 * platform the file will be opened on. An empty result falls back rather than
 * producing a file called `.json`.
 */
export function toFileSlug(name: string, fallback = 'achordeon'): string {
  const slug = name
    // Decompose, then drop the combining marks: `Šárka` becomes `Sarka` rather
    // than `S-rka`, which is what stripping non-ASCII outright would give.
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || fallback;
}

/** `YYYY-MM-DD` — every exported filename carries the day it was made. */
export function fileDate(now = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  // Local, not ISO/UTC: the date in the name is the one the user's clock shows.
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
