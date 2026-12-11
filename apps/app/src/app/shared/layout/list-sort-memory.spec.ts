// ListSortMemory — the last sort a list was given, laid back on arrival
// Spec: PRD-UI-SHELL.md §7 (the URL is a screen's state)

import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
  type UrlTree,
} from '@angular/router';
import { ListSortMemory, restoreListSort } from './list-sort-memory';

describe('ListSortMemory', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('remembers nothing until the person sorts', () => {
    expect(TestBed.inject(ListSortMemory).params('songs')).toEqual({});
  });

  it('survives a reload', () => {
    TestBed.inject(ListSortMemory).save('songs', {
      sort: 'changed',
      dir: 'asc',
    });
    TestBed.resetTestingModule();

    expect(TestBed.inject(ListSortMemory).params('songs')).toEqual({
      sort: 'changed',
      dir: 'asc',
    });
  });

  it('keeps what a change did not touch, and forgets what it turned off', () => {
    const memory = TestBed.inject(ListSortMemory);
    memory.save('songs', { sort: 'created', dir: 'asc' });
    memory.save('songs', { fav: '1' });
    memory.save('songs', { dir: null });

    expect(memory.params('songs')).toEqual({ sort: 'created', fav: '1' });
  });

  it('keeps each list apart', () => {
    const memory = TestBed.inject(ListSortMemory);
    memory.save('songs', { sort: 'created' });

    expect(memory.params('songbookLibrary')).toEqual({});
  });

  it('gives a nav destination the sort of the list it opens', () => {
    const memory = TestBed.inject(ListSortMemory);
    memory.save('songs', { sort: 'created', fav: '1' });

    expect(memory.navParams('/songs')).toEqual({ sort: 'created', fav: '1' });
    expect(memory.navParams('/songbooks')).toEqual({});
  });

  it('shrugs off a stored value it cannot read', () => {
    localStorage.setItem('achordeon.sort', '{not json');

    expect(TestBed.inject(ListSortMemory).params('songs')).toEqual({});
  });
});

describe('restoreListSort', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  function arrive(url: string): boolean | UrlTree {
    const router = TestBed.inject(Router);
    const tree = router.parseUrl(url);
    const route = { queryParams: tree.queryParams } as ActivatedRouteSnapshot;
    const state = { url } as RouterStateSnapshot;
    return TestBed.runInInjectionContext(() =>
      restoreListSort('songs')(route, state),
    ) as boolean | UrlTree;
  }

  it('lets the bare list through while nothing is remembered', () => {
    expect(arrive('/songs')).toBe(true);
  });

  it('lays the remembered sort on a list that arrives without one', () => {
    TestBed.inject(ListSortMemory).save('songs', {
      sort: 'changed',
      fav: '1',
    });

    expect(String(arrive('/songs'))).toBe('/songs?sort=changed&fav=1');
  });

  it('counts a search alone as no sort, and keeps it', () => {
    TestBed.inject(ListSortMemory).save('songs', { sort: 'created' });

    expect(String(arrive('/songs?q=blue'))).toBe('/songs?q=blue&sort=created');
  });

  it.each(['sort=name', 'dir=asc', 'fav=1'])(
    'lets the URL win whole when it carries %s',
    (param) => {
      TestBed.inject(ListSortMemory).save('songs', {
        sort: 'changed',
        dir: 'desc',
      });

      expect(arrive(`/songs?${param}`)).toBe(true);
    },
  );
});
