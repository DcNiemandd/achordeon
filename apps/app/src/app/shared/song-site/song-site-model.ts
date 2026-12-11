// Song site UI contract — plans/import-chord-sheets.md phase 6, ADR-0020.
//
// The vocabulary the Song site dialog and the Song preview dialog speak.
// Declared here rather than imported from data-access, which `app/shared` may
// not touch: structurally the flow's own types, mapped by the shell host, the
// same trick `transfer-model.ts` plays for the Import preview.

/** What went wrong, for the dialog to word (plan Q62). */
export type SongSiteFailureCode =
  | 'rate-limited'
  | 'unsupported-url'
  | 'not-found'
  | 'timeout'
  | 'unavailable';

/** One song on one site, handed back as it came. */
export interface SongSitePickSource {
  readonly site: number;
  readonly id: string;
}

/** One song in the one list, however many sites have it (ADR-0020). */
export interface SongSiteResult {
  readonly title: string;
  readonly artist: string;
  /** The sites' names, for the tags on the row. */
  readonly siteNames: readonly string[];
  readonly sources: readonly SongSitePickSource[];
}

/** A site that has no say in this search: it failed or took too long. */
export interface SongSiteNoticeItem {
  readonly siteName: string;
  readonly reason: 'timeout' | 'unavailable';
}

/** A search result the person picked. */
export interface SongSitePick {
  readonly sources: readonly SongSitePickSource[];
}
