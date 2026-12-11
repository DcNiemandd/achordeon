// Rows written in another tab
//
// Two tabs of the app share one IndexedDB but not their memory: the lists, and
// an open song or songbook, are each tab's own copy. A save in one tab went
// unseen in the other, whose editor then saved its older copy over it. Every
// tab now says which rows it wrote, and the others take them in the same way
// they take in a pull (`SyncService.onPulled`).

import { InjectionToken, inject } from '@angular/core';
import { ACHORDEON_DB } from '../stores/repositories';

/** The ids of rows written underneath the open views: by a pull or another tab. */
export interface PulledRows {
  songs: string[];
  songbooks: string[];
}

/** Says to the other tabs which rows this one wrote, and hears theirs. */
export interface RowChannel {
  post(rows: PulledRows): void;
  /** Rows another tab wrote. Never this tab's own posts. */
  listen(listener: (rows: PulledRows) => void): void;
}

/**
 * The browser's `BroadcastChannel`, named after the database so two libraries
 * (a test's, `?empty`'s) never hear each other. Null where there is none: one
 * tab is all there can be then.
 */
export const ROW_CHANNEL = new InjectionToken<RowChannel | null>(
  'ROW_CHANNEL',
  {
    providedIn: 'root',
    factory: () => {
      if (typeof BroadcastChannel === 'undefined') return null;
      const channel = new BroadcastChannel(
        `achordeon.rows:${inject(ACHORDEON_DB).name}`,
      );
      return {
        post: (rows) => channel.postMessage(rows),
        listen: (listener) => {
          channel.onmessage = (event: MessageEvent<PulledRows>) =>
            listener(event.data);
        },
      };
    },
  },
);
