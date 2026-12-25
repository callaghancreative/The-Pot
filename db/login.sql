-- Login by email code.
--
-- Until now every device made its own anonymous login, and a profile belonged
-- to that login. Adding an email to it (supabase.auth.updateUser) keeps the
-- same user id, so the profile, rounds and standings stay exactly as they are
-- and need nothing from this file.
--
-- This file covers the two things the app can't do by itself:
--
-- 1. Joining two profiles. Someone with one profile on the web and another on
--    their phone logs in to the same email on both. The second device's
--    profile has to move into the first. The device asks for a one-time
--    ticket while it is still on its old anonymous login, then hands the
--    ticket over once it is logged in. Holding both logins is the proof that
--    both profiles belong to the same person. Only an anonymous login can be
--    moved, so an account with an email can never be taken over this way.
--
-- 2. Deleting an account, including its email (Apple requires this).
--
-- Run this in the Supabase SQL editor before the login screens go live.
-- It is safe to run more than once, and it changes no existing rows.

create table if not exists public.profile_moves (
  from_user_id uuid primary key,
  ticket_hash  text not null unique,
  expires_at   timestamptz not null,
  moved_to     uuid -- set once the move is done; the row then stays for good
);

-- No policies: only the functions below can touch it.
alter table public.profile_moves enable row level security;
revoke all on public.profile_moves from public, anon, authenticated;

create or replace function public.start_profile_move()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  ticket text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from auth.users where id = auth.uid() and is_anonymous) then
    raise exception 'Only a profile without a login can be moved.';
  end if;

  delete from public.profile_moves
  where moved_to is null and (from_user_id = auth.uid() or expires_at < now());
  insert into public.profile_moves (ticket_hash, from_user_id, expires_at)
  values (encode(sha256(convert_to(ticket, 'UTF8')), 'hex'), auth.uid(), now() + interval '7 days')
  on conflict (from_user_id) do update
    set ticket_hash = excluded.ticket_hash, expires_at = excluded.expires_at, moved_to = null;
  return ticket;
end;
$$;

-- Moves everything from the ticket's profile into the caller's. All or
-- nothing: any error leaves both profiles untouched. The caller keeps their
-- own name and golfer code, unless they have no profile yet, in which case
-- they take over the old one's name and code.
create or replace function public.finish_profile_move(ticket text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  old uuid;
  already uuid;
  old_name text;
  old_code text;
  fk record;
  leftover boolean;
begin
  if not exists (select 1 from auth.users where id = me and not is_anonymous) then
    raise exception 'Log in first.';
  end if;

  -- "for update" makes a double tap wait its turn instead of moving twice.
  select from_user_id, moved_to into old, already from public.profile_moves
  where ticket_hash = encode(sha256(convert_to(ticket, 'UTF8')), 'hex') and expires_at > now()
  for update;
  -- Trying again after losing signal is fine: the first try did the work.
  if already = me then
    return;
  end if;
  if old is null or already is not null then
    raise exception 'This profile has already been moved, or the request ran out.';
  end if;
  -- The old login may have been given an email of its own since.
  if not exists (select 1 from auth.users where id = old and is_anonymous) then
    raise exception 'Only a profile without a login can be moved.';
  end if;

  select display_name, golfer_code into old_name, old_code from public.profiles where id = old;

  if old_name is not null and not exists (select 1 from public.profiles where id = me) then
    insert into public.profiles (id, display_name, updated_at) values (me, old_name, now());
  else
    old_code := null;
  end if;

  -- Rounds and events this login was running.
  update public.rounds set host_user_id = me where host_user_id = old;
  update public.events set organiser_user_id = me where organiser_user_id = old;
  update public.event_groups g set scorer_user_id = me
    where g.scorer_user_id = old
      -- An event allows one group per scorer.
      and not exists (select 1 from public.event_groups k where k.event_id = g.event_id and k.scorer_user_id = me);

  if old_name is not null then
    -- Rounds played, and season results. A round can only count once.
    update public.players set profile_id = me where profile_id = old;
    update public.event_players set profile_id = me where profile_id = old;
    delete from public.season_results gone using public.season_results kept
      where gone.profile_id = old and kept.profile_id = me and kept.round_id = gone.round_id;
    update public.season_results set profile_id = me where profile_id = old;

    -- Crews.
    update public.golf_groups set created_by = me where created_by = old;
    delete from public.golf_group_members gone using public.golf_group_members kept
      where gone.profile_id = old and kept.profile_id = me and kept.group_id = gone.group_id;
    update public.golf_group_members set profile_id = me where profile_id = old;

    -- Everyone's saved golfers and line-ups that include the old profile.
    delete from public.saved_golfers gone using public.saved_golfers kept
      where gone.linked_profile_id = old and kept.linked_profile_id = me
        and kept.owner_user_id = gone.owner_user_id;
    update public.saved_golfers set linked_profile_id = me where linked_profile_id = old;
    update public.saved_group_members set profile_id = me where profile_id = old;

    -- The old profile's own lists, leaving out people already on the list.
    delete from public.saved_golfers gone using public.saved_golfers kept
      where gone.owner_user_id = old and kept.owner_user_id = me
        and (gone.linked_profile_id = kept.linked_profile_id
          or (gone.linked_profile_id is null and lower(gone.display_name) = lower(kept.display_name)));
    update public.saved_golfers set owner_user_id = me where owner_user_id = old;
    delete from public.saved_golfers where owner_user_id = me and linked_profile_id = me;
    update public.saved_groups g set name = left(g.name, 36) || ' (2)' -- 40 characters at most
      where g.owner_user_id = old
        and exists (select 1 from public.saved_groups k where k.owner_user_id = me and lower(k.name) = lower(g.name));
    update public.saved_groups set owner_user_id = me where owner_user_id = old;

    -- A table added later that points at profiles must be added above too.
    -- Stop here rather than let deleting the old profile lose its rows.
    for fk in
      select c.conrelid::regclass as tbl, a.attname as col
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass
    loop
      execute format('select exists (select 1 from %s where %I = $1)', fk.tbl, fk.col) into leftover using old;
      if leftover then
        raise exception 'Rows in % still belong to the old profile.', fk.tbl;
      end if;
    end loop;
    delete from public.profiles where id = old;

    if old_code is not null then
      update public.profiles set golfer_code = old_code where id = me;
    end if;
  end if;

  update public.profile_moves set moved_to = me where from_user_id = old;
end;
$$;

-- A friend's phone can still have the old profile in memory, in a round being
-- scored or in My Golfers. Anything it saves goes to the new profile instead
-- of being refused.
create or replace function public.follow_moved_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.profile_id := coalesce(
    (select moved_to from public.profile_moves where from_user_id = new.profile_id),
    new.profile_id
  );
  return new;
end;
$$;

do $$
declare
  tbl text;
begin
  foreach tbl in array array['players', 'event_players', 'season_results', 'golf_group_members', 'saved_group_members'] loop
    execute format('drop trigger if exists follow_moved_profile on public.%I', tbl);
    execute format(
      'create trigger follow_moved_profile before insert or update of profile_id on public.%I
         for each row when (new.profile_id is not null) execute function public.follow_moved_profile()', tbl);
  end loop;
end;
$$;

-- Deletes the caller's profile and lists, and wipes their login: the email,
-- every session, and the ways to log in. What is left is a random id with
-- nothing personal attached, kept because rounds other golfers played in can
-- still point to it. The email can be used to sign up again.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Log in first.';
  end if;

  delete from public.profile_moves where from_user_id = me or moved_to = me;
  delete from public.saved_groups where owner_user_id = me;
  delete from public.saved_golfers where owner_user_id = me;
  delete from public.profiles where id = me;

  delete from auth.one_time_tokens where user_id = me;
  delete from auth.identities where user_id = me;
  delete from auth.sessions where user_id = me;
  update auth.users set
    email = null,
    email_confirmed_at = null,
    email_change = '',
    raw_user_meta_data = '{}'::jsonb,
    raw_app_meta_data = '{}'::jsonb,
    is_anonymous = true,
    updated_at = now()
  where id = me;
end;
$$;

revoke all on function public.start_profile_move() from public, anon;
revoke all on function public.finish_profile_move(text) from public, anon;
revoke all on function public.delete_my_account() from public, anon;
revoke all on function public.follow_moved_profile() from public, anon, authenticated;
grant execute on function public.start_profile_move() to authenticated;
grant execute on function public.finish_profile_move(text) to authenticated;
grant execute on function public.delete_my_account() to authenticated;
