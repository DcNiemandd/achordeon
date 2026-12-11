-- Sync ▸ a songbook and its entries are written together, or not at all.
--
-- The push wrote a changed songbook in three requests: upsert the row, delete
-- its entries, insert the new ones. Between the second and the third, the book
-- had no entries, and a device pulling right then took it that way; so did every
-- device if the connection dropped before the insert. The empty book carried the
-- new `updated_at`, so nothing ever corrected it, and the next edit of that book
-- on such a device pushed the empty list back up for everyone.
--
-- One function call is one transaction: nobody sees the book half written, and
-- a failure leaves the old version whole. It also asks `refuse_older_write`
-- first. When the book row is refused as older, its entries are left alone,
-- because they belong to the version that won.
--
-- `security invoker`: it runs as the caller, so RLS fences it exactly like the
-- direct writes it replaces, and `owner` defaults to `auth.uid()` as before.

create or replace function public.push_songbook(book jsonb, entries uuid[])
  returns void
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  r public.songbooks;
  written integer;
begin
  r := jsonb_populate_record(null::public.songbooks, book);

  insert into public.songbooks
    (id, name, title, subtitle, author, settings, print,
     created_at, updated_at, deleted_at)
  values
    (r.id, coalesce(r.name, ''), coalesce(r.title, ''),
     coalesce(r.subtitle, ''), coalesce(r.author, ''),
     coalesce(r.settings, '{}'::jsonb), r.print,
     coalesce(r.created_at, 0), coalesce(r.updated_at, 0), r.deleted_at)
  on conflict (id) do update set
    name = excluded.name,
    title = excluded.title,
    subtitle = excluded.subtitle,
    author = excluded.author,
    settings = excluded.settings,
    print = excluded.print,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at,
    deleted_at = excluded.deleted_at;

  get diagnostics written = row_count;
  if written = 0 then
    return;
  end if;

  delete from public.songbook_songs where songbook_id = r.id;
  insert into public.songbook_songs (songbook_id, song_id, position)
    select r.id, e.song_id, (e.ord - 1)::integer
    from unnest(entries) with ordinality as e(song_id, ord);
end;
$$;

revoke execute on function public.push_songbook(jsonb, uuid[]) from public, anon;
grant execute on function public.push_songbook(jsonb, uuid[]) to authenticated;
