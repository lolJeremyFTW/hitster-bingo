-- Hitster Bingo: tabellen dicht, kamers alleen nog via functies
--
-- In 001 mocht iedere bezoeker alle kamers met codes, namen en spelstanden
-- opvragen, wijzigen en wissen. Een kamercode was daar niet voor nodig. Vanaf
-- hier kan een bezoeker niets meer rechtstreeks met de tabellen: alles loopt
-- via de functies hieronder, en die vragen allemaal om de kamercode.
--
-- Wat hetzelfde blijft: er zijn geen accounts. Wie de code van een kamer heeft,
-- kan meespelen en dus ook de spelstand van die kamer lezen, en wie een naam
-- uit de kamer intypt neemt die speler over. Zet hier geen persoonsgegevens in.
--
-- Draaien: na 001, Supabase Dashboard → SQL Editor → plakken → Run.
-- Opnieuw draaien mag, maar niet meer na 003: die vervangt de functies die een
-- speler op naam overnemen of zonder geheim opslaan. Toch gebeurd, draai dan
-- 003 opnieuw.

-- ---------------------------------------------------------------------------
-- Rechtstreekse toegang intrekken
-- ---------------------------------------------------------------------------

drop policy if exists playlists_read  on hitster.playlists;
drop policy if exists playlists_write on hitster.playlists;
drop policy if exists tracks_read     on hitster.tracks;
drop policy if exists tracks_write    on hitster.tracks;
drop policy if exists rooms_all       on hitster.rooms;
drop policy if exists players_all     on hitster.players;

revoke all on all tables    in schema hitster from anon, authenticated;
revoke all on all sequences in schema hitster from anon, authenticated;

alter default privileges in schema hitster
  revoke all on tables from anon, authenticated;
alter default privileges in schema hitster
  revoke all on sequences from anon, authenticated;

-- De app luistert niet meer naar de tabellen zelf. Telefoons seinen elkaar
-- "er is iets veranderd" en halen de stand dan op met room_snapshot.
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'hitster' and tablename = 'rooms'
  ) then
    alter publication supabase_realtime drop table hitster.rooms;
  end if;

  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'hitster' and tablename = 'players'
  ) then
    alter publication supabase_realtime drop table hitster.players;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Functies
--
-- security definer: ze draaien met de rechten van de eigenaar, daarom een leeg
-- search_path en overal het schema voluit.
-- ---------------------------------------------------------------------------

/* Kamer met spelers en stand, of null als de code niet bestaat. */
create or replace function hitster.room_snapshot(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'mode', r.mode,
    'state', r.state,
    'players', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'name', p.name, 'isHost', p.is_host, 'joinedAt', p.joined_at
        ) order by p.joined_at, p.id)
      from hitster.players p
      where p.room_code = r.code
    ), '[]'::jsonb)
  )
  from hitster.rooms r
  where r.code = p_code;
$$;

/*
 * Nieuwe kamer met de host erin. Geeft het id van de host terug, of null als de
 * code al bezet is; de app kiest dan een andere. Een bestaande kamer wordt dus
 * nooit overschreven.
 */
create or replace function hitster.create_room(p_code text, p_mode text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid;
begin
  if p_code !~ '^[A-Z0-9]{4,8}$'
     or p_mode not in ('sideA', 'sideB', 'custom', 'campfire', 'classic')
     or coalesce(length(trim(p_name)), 0) = 0 then
    raise exception 'ongeldige kamer';
  end if;

  -- Kamers van vorige week opruimen, anders raken de korte codes op
  delete from hitster.rooms where updated_at < now() - interval '7 days';

  insert into hitster.rooms (code, mode) values (p_code, p_mode)
  on conflict (code) do nothing;
  if not found then
    return null;
  end if;

  insert into hitster.players (room_code, name, is_host)
  values (p_code, left(trim(p_name), 20), true)
  returning id into v_player;

  return v_player;
end;
$$;

/*
 * Meedoen. Staat de naam al in de kamer, dan is dat dezelfde speler die
 * terugkomt. Geeft het speler-id terug, of null als de kamer niet bestaat.
 */
create or replace function hitster.join_room(p_code text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text := left(trim(p_name), 20);
  v_player uuid;
begin
  if coalesce(length(v_name), 0) = 0 then
    raise exception 'ongeldige naam';
  end if;

  -- Op slot, zodat twee keer tikken niet twee spelers met dezelfde naam geeft
  perform 1 from hitster.rooms where code = p_code for update;
  if not found then
    return null;
  end if;

  select id into v_player
  from hitster.players
  where room_code = p_code and lower(name) = lower(v_name)
  order by joined_at, id
  limit 1;

  if v_player is null then
    insert into hitster.players (room_code, name)
    values (p_code, v_name)
    returning id into v_player;
  end if;

  return v_player;
end;
$$;

/*
 * Schrijft de stand alleen als de kamer nog op de verwachte revisie staat. Zo
 * kunnen twee telefoons die tegelijk iets doen elkaars zet niet overschrijven.
 * Geeft {saved, state} terug; is iemand voor geweest, dan is state diens stand.
 * Null als de kamer niet bestaat of de speler er niet in zit.
 */
create or replace function hitster.save_room_state(
  p_code text, p_player uuid, p_expected_rev integer, p_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state jsonb;
begin
  -- Null apart weigeren: null + 1 is null, en dat is gelijk aan een ontbrekende rev
  if p_expected_rev is null
     or jsonb_typeof(p_state) is distinct from 'object'
     or (p_state->>'rev')::integer is distinct from p_expected_rev + 1
     or length(p_state::text) > 500000 then
    raise exception 'ongeldige spelstand';
  end if;

  select r.state into v_state
  from hitster.rooms r
  where r.code = p_code
    and exists (
      select 1 from hitster.players p where p.id = p_player and p.room_code = r.code
    )
  for update;
  if not found then
    return null;
  end if;

  if coalesce((v_state->>'rev')::integer, 0) is distinct from p_expected_rev then
    return jsonb_build_object('saved', false, 'state', v_state);
  end if;

  update hitster.rooms set state = p_state where code = p_code;
  return jsonb_build_object('saved', true);
end;
$$;

create or replace function hitster.leave_room(p_code text, p_player uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from hitster.players where id = p_player and room_code = p_code;
$$;

-- Functies zijn standaard voor iedereen uitvoerbaar; alleen deze vijf openzetten
revoke execute on all functions in schema hitster from public;
grant execute on function
  hitster.room_snapshot(text),
  hitster.create_room(text, text, text),
  hitster.join_room(text, text),
  hitster.save_room_state(text, uuid, integer, jsonb),
  hitster.leave_room(text, uuid)
  to anon, authenticated;
