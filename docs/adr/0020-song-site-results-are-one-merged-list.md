# 20. Song site results are one merged, ranked list

Date: 2026-12-04

## Status

Accepted. Supersedes plan Q16 (results grouped by site, duplicates not merged)
and the per-song site and link of Q19 and Q57.

## Context

With a second Song site (velkyzpevnik.cz) the same song turns up twice, once
per group, and the user has to compare groups to see it. plnyzpevnik also
searches lyrics, so a group can lead with songs that only mention the words.

## Decision

**The function merges and ranks, in one `find`.** It returns
`{ hits, unavailable }`: each hit is a song with the `sources` (site and id)
that have it, and `unavailable` names the sites that failed or timed out. The
old `search` is dropped, not kept beside it. Merging lives in the function for
the same reason the sites do (ADR-0019): tuning it is a deploy.

**A merge is strict.** Two hits are one song only when the title matches and
the artist matches as a set of words, both after dropping case, diacritics and
punctuation. `Žbirka, Miroslav` is `Miroslav Žbirka`, `Jiří Bureš` is not
`Jiri Bures Music`. A song with no artist is never merged. A missed merge shows
the same song twice; a wrong one shows a different song as its version, which
is worse.

**Ranked by how the name meets the query,** in tiers: the title is the query,
starts with it, holds every word, title and artist together hold every word,
then neither. Within a tier the sites take turns, each in its own order. Lyrics
matches land in the last tier, at the bottom, never dropped.

**A song is fetched from all its sources.** `song({ sources })` returns every
version of every source, each carrying its `site`, `format` and `url`. The
version picker leads each with its site, and "from <site>" follows the version
on show. A source that fails leaves the others.

## Consequences

- An app from before this change gets `bad-action` for its search and reports
  the sites as not answering, until it updates. A link pasted there still
  opens, with an empty "from" line.
- Every search waits for the slowest site, within the per-site timeout.
- Opening a merged song costs one upstream request per source.
