-- Hitster Bingo: een geheim per speler
--
-- In 002 was een naam genoeg om een speler of de host over te nemen: meedoen met
-- een naam die al in de kamer stond gaf diens id terug, en met dat id kon je
-- opslaan en verlaten. Vanaf hier hoort bij elke speler een geheim. Het toestel
-- van de speler bedenkt het en stuurt het mee; de database bewaart alleen de
-- hash. room_snapshot (002) blijft zoals hij is en geeft er niets van terug.
--
-- Wat hetzelfde blijft: wie de code van een kamer heeft, kan meedoen onder een
-- vrije naam, de spelstand lezen en als speler zetten doen.
--
-- Spelers van vóór deze migratie hebben geen geheim en zijn dus niet meer over
-- te nemen; open voor een lopend spel een nieuwe kamer. De app van na deze
-- migratie werkt niet met alleen 001 en 002, en andersom.
--
-- Draaien: na 002, Supabase Dashboard → SQL Editor → plakken → Run.
-- Opnieuw draaien mag. Draai daarna 002 niet nog eens: dat zet de oude functies
-- zonder geheim terug. Is dat toch gebeurd, draai dan 003 opnieuw.

alter table hitster.players add column if not exists secret_hash text;

-- Andere argumenten geven in Postgres een tweede functie naast de oude. Zonder
-- deze regels bleven de versies zonder geheim gewoon aan te roepen.
drop function if exists hitster.create_room(text, text, text);
drop function if exists hitster.join_room(text, text);
drop function if exists hitster.save_room_state(text, uuid, integer, jsonb);
drop function if exists hitster.leave_room(text, uuid);

/* Weigert een geheim dat te kort is om niet te raden te zijn. */
create or replace function hitster.hash_secret(p_secret text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_secret is null or length(p_secret) not between 32 and 200 then
    raise exception 'ongeldig geheim';
  end if;
  return encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
end;
$$;

/*
 * Nieuwe kamer met de host erin. Geeft het id van de host terug, of null als de
 * code al bezet is; de app kiest dan een andere. Een bestaande kamer wordt dus
 * nooit overschreven.
 */
create or replace function hitster.create_room(p_code text, p_mode text, p_name text, p_secret text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash   text := hitster.hash_secret(p_secret);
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

  insert into hitster.players (room_code, name, is_host, secret_hash)
  values (p_code, left(trim(p_name), 20), true, v_hash)
  returning id into v_player;

  return v_player;
end;
$$;

/*
 * Meedoen. Geeft {player} terug, of null als de kamer niet bestaat. Staat de
 * naam al in de kamer, dan krijgt alleen wie het geheim van die speler heeft
 * hem terug; een ander krijgt {taken: true}.
 */
create or replace function hitster.join_room(p_code text, p_name text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text := left(trim(p_name), 20);
  v_hash   text := hitster.hash_secret(p_secret);
  v_player uuid;
  v_known  text;
begin
  if coalesce(length(v_name), 0) = 0 then
    raise exception 'ongeldige naam';
  end if;

  -- Op slot, zodat twee keer tikken niet twee spelers met dezelfde naam geeft
  perform 1 from hitster.rooms where code = p_code for update;
  if not found then
    return null;
  end if;

  select id, secret_hash into v_player, v_known
  from hitster.players
  where room_code = p_code and lower(name) = lower(v_name)
  order by joined_at, id
  limit 1;

  if v_player is null then
    insert into hitster.players (room_code, name, secret_hash)
    values (p_code, v_name, v_hash)
    returning id into v_player;
  elsif v_known is distinct from v_hash then
    return jsonb_build_object('taken', true);
  end if;

  return jsonb_build_object('player', v_player);
end;
$$;

/*
 * Schrijft de stand alleen als de kamer nog op de verwachte revisie staat. Zo
 * kunnen twee telefoons die tegelijk iets doen elkaars zet niet overschrijven.
 * Geeft {saved, state} terug; is iemand voor geweest, dan is state diens stand.
 * Null als de kamer niet bestaat, de speler er niet in zit of het geheim niet
 * van die speler is.
 */
create or replace function hitster.save_room_state(
  p_code text, p_player uuid, p_secret text, p_expected_rev integer, p_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash  text := hitster.hash_secret(p_secret);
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
      select 1 from hitster.players p
      where p.id = p_player and p.room_code = r.code and p.secret_hash = v_hash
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

create or replace function hitster.leave_room(p_code text, p_player uuid, p_secret text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from hitster.players
  where id = p_player and room_code = p_code and secret_hash = hitster.hash_secret(p_secret);
$$;

-- Nieuwe functies zijn weer voor iedereen uitvoerbaar; alleen deze openzetten
revoke execute on all functions in schema hitster from public;
grant execute on function
  hitster.room_snapshot(text),
  hitster.create_room(text, text, text, text),
  hitster.join_room(text, text, text),
  hitster.save_room_state(text, uuid, text, integer, jsonb),
  hitster.leave_room(text, uuid, text)
  to anon, authenticated;

-- De API onthoudt welke functies er zijn; laat hem opnieuw kijken
notify pgrst, 'reload schema';
