import { saveFile } from './file-io';

const IPAD_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

describe('saveFile', () => {
  let postMessage: jest.Mock;
  let clicked: string[];

  beforeEach(() => {
    clicked = [];
    // jsdom has none: two ports wired straight to each other.
    (globalThis as { MessageChannel?: unknown }).MessageChannel = class {
      port1: { onmessage?: (e: { data: unknown }) => void } = {};
      port2 = {
        postMessage: (data: unknown) => this.port1.onmessage?.({ data }),
      };
    };
    // A worker that answers "no path", so the anchor still runs after it.
    postMessage = jest.fn((_msg: unknown, ports: MessagePort[]) =>
      ports[0].postMessage({ path: null }),
    );
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: { postMessage } },
    });
    URL.createObjectURL = jest.fn(() => 'blob:pdf');
    URL.revokeObjectURL = jest.fn();
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push(this.download);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function as(ua: string): void {
    jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  }

  // WebKit fetches a worker-served download again from the network, where it
  // finds index.html: an iPad saved the app's page instead of the PDF.
  it('saves through the anchor on Safari, never through the worker', async () => {
    as(IPAD_SAFARI);
    await saveFile(new Blob(['%PDF']), 'song.pdf');
    expect(postMessage).not.toHaveBeenCalled();
    expect(clicked).toEqual(['song.pdf']);
  });

  it('still offers the worker the file elsewhere', async () => {
    as(CHROME);
    await saveFile(new Blob(['%PDF']), 'song.pdf');
    expect(postMessage).toHaveBeenCalled();
  });
});
