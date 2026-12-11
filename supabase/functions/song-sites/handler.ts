// The Song sites contract (plan phase 5, ADR-0019, ADR-0020): `sites`, `find`,
// `song`.
//
// Kept apart from `index.ts` so it can be driven without a server, a database
// or the network: everything it reaches out to arrives in `Deps`.

import { merge, type Source } from './merge.ts';
import type { Fetch, SongPage } from './site.ts';
import { SITES } from './sites.ts';

export interface Deps {
  /** How the upstream sites are reached. */
  readonly fetch: Fetch;
  /** Whether this caller has used up the window (plan Q55). */
  readonly isRateLimited: (req: Request) => Promise<boolean>;
  /** How long one site may take before its group says so (plan Q16). */
  readonly timeoutMs: number;
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail(405, 'method-not-allowed');

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail(400, 'malformed');
  }

  // Only what reaches a site is counted: asking which sites there are is free.
  if (body.action === 'find' || body.action === 'song') {
    if (await deps.isRateLimited(req)) return fail(429, 'rate-limited');
  }

  switch (body.action) {
    case 'sites':
      return ok(
        [...SITES].map(([site, { name, urlHint }]) => ({
          site,
          name,
          urlHint,
        })),
      );
    case 'find': {
      const q = typeof body.q === 'string' ? body.q.trim() : '';
      if (q.length < QUERY_MIN || q.length > QUERY_MAX) {
        return fail(400, 'bad-query');
      }
      return ok(await find(q, deps));
    }
    case 'song':
      return await song(body, deps);
    default:
      return fail(400, 'bad-action');
  }
}

/** Shorter finds everything, longer is not a song name. */
const QUERY_MIN = 2;
const QUERY_MAX = 200;

/**
 * Every site at once, merged into one ranked list (ADR-0020).
 *
 * A site that fails or is slow costs only its own hits: the rest still answer,
 * and `unavailable` names it with a code the app words.
 */
async function find(q: string, deps: Deps) {
  const answers = await Promise.all(
    [...SITES].map(async ([site, adapter]) => {
      try {
        return {
          site,
          hits: await withTimeout(deps, (fetch) => adapter.search(q, fetch)),
        };
      } catch (error) {
        return { site, hits: [], reason: errorCode(error) };
      }
    }),
  );
  return {
    hits: merge(q, answers),
    unavailable: answers.flatMap(({ site, reason }) =>
      reason ? [{ site, reason }] : [],
    ),
  };
}

/** More than this is not one song, it is a crawl. */
const SOURCES_MAX = 8;

/**
 * One song, raw, from every source at once: the function never converts (plan,
 * contract). Each version says which site it came from, for "from <site>"
 * (ADR-0020). A source that fails leaves the others; the song is missing only
 * when no source has it, and down only when every source is.
 */
async function song(
  body: Record<string, unknown>,
  deps: Deps,
): Promise<Response> {
  let sources: Source[] | null;
  if (typeof body.url === 'string') {
    // The site decides whether a link is one of its songs (plan Q15).
    const found = fromUrl(body.url);
    if (!found) return fail(422, 'unsupported-url');
    sources = [found];
  } else {
    sources = readSources(body.sources);
    if (!sources) return fail(400, 'bad-song');
  }

  const pages = await Promise.all(
    sources.map(async ({ site, id }) => {
      const adapter = SITES.get(site)!;
      try {
        const page = await withTimeout(deps, (fetch) =>
          adapter.song(id, fetch),
        );
        return { site, id, page };
      } catch (error) {
        return { site, id, error: errorCode(error) };
      }
    }),
  );

  const found = pages.filter(
    (p): p is { site: number; id: string; page: SongPage } =>
      !!p.page && p.page.versions.length > 0,
  );
  if (found.length === 0) {
    const errors = pages.flatMap((p) => (p.error ? [p.error] : []));
    if (errors.length < pages.length) return fail(404, 'not-found');
    const code = errors.includes('unavailable') ? 'unavailable' : 'timeout';
    return fail(code === 'timeout' ? 504 : 502, code);
  }

  const [first] = found;
  return ok({
    title: first.page.title,
    artist: first.page.artist,
    versions: found.flatMap(({ site, id, page }) => {
      const adapter = SITES.get(site)!;
      return page.versions.map(({ label, text }) => ({
        site,
        label,
        text,
        format: adapter.format,
        url: adapter.urlOf(id),
      }));
    }),
  });
}

/** `[{ site, id }, …]` naming sites we have, or null. */
function readSources(raw: unknown): Source[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > SOURCES_MAX) {
    return null;
  }
  const sources: Source[] = [];
  for (const s of raw as Record<string, unknown>[]) {
    if (
      typeof s?.site !== 'number' ||
      !SITES.has(s.site) ||
      typeof s.id !== 'string' ||
      s.id === ''
    ) {
      return null;
    }
    sources.push({ site: s.site, id: s.id });
  }
  return sources;
}

/** The site and our id for a pasted link, or null when no site reads it. */
function fromUrl(raw: string): Source | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  for (const [site, adapter] of SITES) {
    const id = adapter.idFromUrl(url);
    if (id !== null) return { site, id };
  }
  return null;
}

/** Run `job` with a fetch that gives up after `deps.timeoutMs`. */
async function withTimeout<T>(
  deps: Deps,
  job: (fetch: Fetch) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    return await job((input, init) =>
      deps.fetch(input, { ...init, signal: controller.signal }),
    );
  } finally {
    clearTimeout(timer);
  }
}

function errorCode(error: unknown): 'timeout' | 'unavailable' {
  return error instanceof DOMException && error.name === 'AbortError'
    ? 'timeout'
    : 'unavailable';
}

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

/** A code, not a sentence: the app owns the wording (plan Q56). */
function fail(status: number, reason: string): Response {
  return new Response(JSON.stringify({ reason }), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
