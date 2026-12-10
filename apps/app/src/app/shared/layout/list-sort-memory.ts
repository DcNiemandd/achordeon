// The last sort a list was given, laid back on arrival — UX ▸ list sort
// Spec: PRD-UI-SHELL.md §7 (the URL is a screen's state)

import { Injectable, inject, signal } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';

const KEY = 'achordeon.sort';

/** The lists that sort. The songbook builder's library pane is one list
 * whichever book is open: a sort is a habit, not a fact about a book. */
export type SortScope = 'songs' | 'songbookLibrary';

/** The nav destinations that open a list straight away. The songbook
 * library is reached through a book, never from the nav. */
const NAV_SCOPES: Readonly<Record<string, SortScope>> = { '/songs': 'songs' };

/** The URL params a sort is made of. The search (`q`) is not one of them. */
const SORT_PARAMS = ['sort', 'dir', 'fav'] as const;
type SortParam = (typeof SORT_PARAMS)[number];

/** A list's sort as the URL spells it. Absent means the list's default. */
export type SortParams = Partial<Record<SortParam, string>>;

/**
 * The sort each list was last given by the person using it — so a list opened
 * from the nav, after a reload or from a bare link comes up sorted the way they
 * left it, not by name every time.
 *
 * **The URL still holds the sort** (§7). This only fills in a URL that arrives
 * with no sort at all (`restoreListSort`), and a URL that carries any part of
 * one wins whole. So a shared link shows what was shared, and the address bar
 * never disagrees with the list.
 *
 * **Saved only from the person's own changes**, never from a URL that arrived:
 * opening someone's link must not change how your own list opens next time.
 *
 * Strings, as the URL spells them, not the explorer's types: each page already
 * narrows its params, and a stored value it does not recognise falls back to
 * the default the same way a hand-typed URL does.
 *
 * `localStorage`, beside the other device-local UI prefs (`UiStore`): read
 * synchronously, never synced.
 */
@Injectable({ providedIn: 'root' })
export class ListSortMemory {
  /** A signal, so a nav link carrying the sort follows each change. */
  private readonly sorts = signal<Partial<Record<SortScope, SortParams>>>(
    this.read(),
  );

  /** The remembered sort for `scope`: only what differs from the default. */
  params(scope: SortScope): SortParams {
    return { ...this.sorts()[scope] };
  }

  /**
   * The query a nav link to `route` should carry: the sort of the list it
   * opens, or nothing. The guard cannot do this part, because a click on Songs
   * while already on `/songs` changes only the query, and guards do not run
   * for that. Without it the list would fall back to the default sort.
   */
  navParams(route: string): SortParams {
    const scope = NAV_SCOPES[route];
    return scope ? this.params(scope) : {};
  }

  /**
   * Record a change the person made. `null` means "back to the default" and
   * forgets the param; a param the change does not mention is kept.
   */
  save(
    scope: SortScope,
    change: Partial<Record<SortParam, string | null>>,
  ): void {
    const next: SortParams = { ...this.sorts()[scope] };
    for (const param of SORT_PARAMS) {
      const value = change[param];
      if (value === null) {
        delete next[param];
      } else if (value !== undefined) {
        next[param] = value;
      }
    }
    this.sorts.update((all) => ({ ...all, [scope]: next }));
    try {
      localStorage.setItem(KEY, JSON.stringify(this.sorts()));
    } catch {
      // Private mode or quota: the sort is a convenience, not worth an error.
    }
  }

  private read(): Partial<Record<SortScope, SortParams>> {
    try {
      const raw = localStorage.getItem(KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object'
        ? (parsed as Partial<Record<SortScope, SortParams>>)
        : {};
    } catch {
      return {};
    }
  }
}

/**
 * On arrival at a list, put its remembered sort into a URL that has none.
 *
 * A guard, so the list is never fetched in the default order first and then
 * again. Guards do not run again when only the query changes, which is what
 * makes this "on arrival": turning favourites first off drops `fav` from the
 * URL, and the remembered `fav=1` must not come straight back.
 *
 * Any one of `sort`, `dir` or `fav` in the URL and the URL wins whole. A search
 * alone is not a sort, so it keeps the remembered one.
 */
export function restoreListSort(scope: SortScope): CanActivateFn {
  return (route, state) => {
    if (SORT_PARAMS.some((param) => route.queryParams[param] !== undefined)) {
      return true;
    }
    const saved = inject(ListSortMemory).params(scope);
    if (Object.keys(saved).length === 0) {
      return true;
    }
    const tree = inject(Router).parseUrl(state.url);
    tree.queryParams = { ...tree.queryParams, ...saved };
    return tree;
  };
}
