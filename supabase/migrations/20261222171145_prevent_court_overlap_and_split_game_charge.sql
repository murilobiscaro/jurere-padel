alter table public.games
  add column if not exists players text[] not null default '{}'::text[];

create or replace function public.prevent_court_time_overlap() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_court_id uuid;
  v_date date;
  v_start_time time;
  v_end_time time;
  v_id uuid;
  v_conflict boolean;
begin
  if tg_op = 'DELETE' then return old; end if;
  v_id := new.id;
  if tg_table_name = 'bookings' then
    if new.status <> 'confirmed' then return new; end if;
  end if;
  v_court_id := new.court_id;
  v_date := new.date;
  v_start_time := new.start_time;
  v_end_time := new.end_time;
  if v_court_id is null then return new; end if;

  perform pg_advisory_xact_lock(hashtext(v_court_id::text), hashtext(v_date::text));
  select exists (
    select 1 from public.bookings b
    where b.court_id = v_court_id and b.date = v_date and b.status = 'confirmed'
      and b.id <> v_id and b.start_time < v_end_time and b.end_time > v_start_time
    union all
    select 1 from public.games g
    where g.court_id = v_court_id and g.date = v_date
      and g.id <> v_id and g.start_time < v_end_time and g.end_time > v_start_time
  ) into v_conflict;
  if v_conflict then
    raise exception 'Conflito: este horário já está ocupado nesta quadra por uma reserva ou jogo.';
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_court_time_overlap on public.bookings;
create trigger bookings_court_time_overlap
before insert or update on public.bookings
for each row execute function public.prevent_court_time_overlap();
drop trigger if exists games_court_time_overlap on public.games;
create trigger games_court_time_overlap
before insert or update on public.games
for each row execute function public.prevent_court_time_overlap();

create or replace function public.save_game(
  p_game_id uuid,
  p_court_id uuid,
  p_client_id uuid,
  p_date date,
  p_start_time time,
  p_end_time time,
  p_hours numeric,
  p_price numeric,
  p_players text[],
  p_notes text,
  p_split_count integer,
  p_add_to_order boolean
) returns uuid
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_game_id uuid;
  v_order_id uuid;
  v_players text[] := coalesce(p_players, '{}'::text[]);
  v_total_cents bigint;
  v_base_cents bigint;
  v_remainder bigint;
  v_share_cents bigint;
  v_player_name text;
  v_index integer;
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  if p_court_id is null then raise exception 'Selecione uma quadra.'; end if;
  if p_hours is null or p_hours <= 0 or p_price is null or p_price < 0
    or p_start_time is null or p_end_time is null or p_end_time <= p_start_time then
    raise exception 'Informe duração, horário e valor válidos.';
  end if;
  if p_split_count is null or p_split_count < 1 or p_split_count > 99 then
    raise exception 'O rateio deve ser dividido entre 1 e 99 pessoas.';
  end if;

  if p_game_id is null then
    insert into public.games(court_id, client_id, date, start_time, end_time, hours, price, players, notes)
    values (p_court_id, p_client_id, p_date, p_start_time, p_end_time, p_hours, p_price, v_players, p_notes)
    returning id into v_game_id;
  else
    update public.games
      set court_id = p_court_id, client_id = p_client_id, date = p_date,
          start_time = p_start_time, end_time = p_end_time, hours = p_hours,
          price = p_price, players = v_players, notes = p_notes
      where id = p_game_id
      returning id into v_game_id;
    if v_game_id is null then raise exception 'Jogo não encontrado.'; end if;
  end if;

  if coalesce(p_add_to_order, false) then
    if p_client_id is null then raise exception 'Selecione o cliente responsável pela comanda.'; end if;
    select o.id into v_order_id from public.orders o
    where o.client_id is not distinct from p_client_id and o.status in ('open', 'partial')
    order by o.created_at desc limit 1;
    if v_order_id is null then
      insert into public.orders(client_id, status) values (p_client_id, 'open') returning id into v_order_id;
    end if;

    v_total_cents := round(p_price * 100)::bigint;
    v_base_cents := v_total_cents / p_split_count;
    v_remainder := v_total_cents % p_split_count;
    for v_index in 1..p_split_count loop
      v_share_cents := v_base_cents + case when v_index <= v_remainder then 1 else 0 end;
      v_player_name := coalesce(nullif(btrim(v_players[v_index]), ''), format('Pessoa %s', v_index));
      insert into public.order_items(order_id, item_type, reference_id, description, unit_price, quantity)
      values (
        v_order_id, 'game', v_game_id,
        format('Horário da quadra · %s · %s (%s/%s)', to_char(p_date, 'DD/MM/YYYY'), v_player_name, v_index, p_split_count),
        v_share_cents::numeric / 100, 1
      );
    end loop;
  end if;
  return v_game_id;
end;
$$;
revoke all on function public.save_game(uuid, uuid, uuid, date, time, time, numeric, numeric, text[], text, integer, boolean) from public, anon;
grant execute on function public.save_game(uuid, uuid, uuid, date, time, time, numeric, numeric, text[], text, integer, boolean) to authenticated;
