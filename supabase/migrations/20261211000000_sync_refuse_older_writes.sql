-- Sync ▸ the cloud refuses a write older than the row it already holds.
--
-- Sync is per-row last-write-wins on `updated_at` (ADR-0004), but until now only
-- the client applied the rule. The push was a plain upsert, so whatever arrived
-- last replaced the row, newer or not: a device that had been offline pushed its
-- older edit over another device's newer one, or brought a song back to life that
-- the other device had deleted. The other device never pulled the row again (its
-- copy was already newer), so the two disagreed for good.
--
-- The rule now holds at the table too. An UPDATE whose `updated_at` is older than
-- the stored one is skipped (the trigger returns null, which leaves the row as it
-- was and is not an error, so the rest of the push still lands). Equal is let
-- through: it is the same version, and it is also every write that does not touch
-- `updated_at` at all, such as the server setting `profiles.plan`.

create or replace function public.refuse_older_write()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.updated_at < old.updated_at then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists refuse_older_write on public.songs;
create trigger refuse_older_write
  before update on public.songs
  for each row execute function public.refuse_older_write();

drop trigger if exists refuse_older_write on public.songbooks;
create trigger refuse_older_write
  before update on public.songbooks
  for each row execute function public.refuse_older_write();

drop trigger if exists refuse_older_write on public.profiles;
create trigger refuse_older_write
  before update on public.profiles
  for each row execute function public.refuse_older_write();
