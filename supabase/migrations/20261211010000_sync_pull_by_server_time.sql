-- Sync ▸ a pull asks "what reached the server since I last looked", in server time.
--
-- A pull used to ask for rows whose `updated_at` was past the puller's own last
-- sync. But `updated_at` is when the row was EDITED, on the device that edited
-- it, and a row reaches the server later than that: three seconds later behind
-- the push debounce, an hour later after an hour offline. Any device that synced
-- in between had already moved its mark past the edit, so it never pulled the row
-- at all. Clock skew between devices did the same with no delay needed.
--
-- `synced_at` is stamped by the server whenever a row is written, so it orders
-- rows by when they ARRIVED, which is the only order a "since I last looked"
-- question can be asked in. It is microseconds since the epoch, as a bigint like
-- the other clocks here, from `clock_timestamp()` so that the rows of one push
-- still get distinct, increasing stamps. `updated_at` keeps its job: it is the
-- last-write-wins clock the merge and `refuse_older_write` compare.
--
-- The trigger is named to sort AFTER `refuse_older_write`: Postgres fires BEFORE
-- triggers in name order, and a write that one skips must not be stamped.

alter table public.songs
  add column if not exists synced_at bigint not null default 0;
alter table public.songbooks
  add column if not exists synced_at bigint not null default 0;
alter table public.profiles
  add column if not exists synced_at bigint not null default 0;

-- Existing rows get a stamp in the same unit, so a pull ordered by it is
-- sensible from the start. Every client pulls everything once after this
-- release anyway (its new cursor starts at 0).
update public.songs set synced_at = updated_at * 1000 where synced_at = 0;
update public.songbooks set synced_at = updated_at * 1000 where synced_at = 0;
update public.profiles set synced_at = updated_at * 1000 where synced_at = 0;

create or replace function public.stamp_synced_at()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.synced_at := (extract(epoch from clock_timestamp()) * 1000000)::bigint;
  return new;
end;
$$;

drop trigger if exists stamp_synced_at on public.songs;
create trigger stamp_synced_at
  before insert or update on public.songs
  for each row execute function public.stamp_synced_at();

drop trigger if exists stamp_synced_at on public.songbooks;
create trigger stamp_synced_at
  before insert or update on public.songbooks
  for each row execute function public.stamp_synced_at();

drop trigger if exists stamp_synced_at on public.profiles;
create trigger stamp_synced_at
  before insert or update on public.profiles
  for each row execute function public.stamp_synced_at();

-- The pull pages through rows in (synced_at, id) order.
create index if not exists songs_owner_synced_idx
  on public.songs (owner, synced_at, id);
create index if not exists songbooks_owner_synced_idx
  on public.songbooks (owner, synced_at, id);

-- No grant needed: `profiles` is readable whole, and nothing writes `synced_at`
-- from the client (the trigger overwrites whatever is sent).
