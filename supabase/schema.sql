-- Esquema inicial do Jurere Padel. Execute no SQL Editor do Supabase.
-- O acesso do aplicativo exige um usuário autenticado. Não habilite cadastro público.
create extension if not exists pgcrypto;

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  phone text,
  notes text,
  playing_category text check (playing_category is null or playing_category in ('Open', '2', '3', '4', '5', '6', 'Iniciante')),
  created_at timestamptz not null default now()
);

create table if not exists public.courts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  category text not null default 'Outros',
  price numeric(10,2) not null default 0 check (price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  court_id uuid not null references public.courts(id) on delete restrict,
  client_id uuid references public.clients(id) on delete set null,
  date date not null,
  start_time time not null,
  end_time time not null,
  notes text,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);
create index if not exists bookings_court_day_idx on public.bookings(court_id, date, start_time) where status = 'confirmed';

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  court_id uuid references public.courts(id) on delete set null,
  date date not null,
  start_time time not null,
  end_time time not null,
  hours numeric(4,1) not null check (hours > 0),
  price numeric(10,2) not null default 0 check (price >= 0),
  players text[] not null default '{}'::text[],
  responsible_client_ids uuid[] not null default '{}'::uuid[],
  notes text,
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  client_id uuid references public.clients(id) on delete set null,
  status text not null default 'open' check (status in ('open', 'partial', 'paid', 'cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  item_type text not null check (item_type in ('product', 'game')),
  reference_id uuid,
  description text not null,
  unit_price numeric(10,2) not null check (unit_price >= 0),
  quantity integer not null default 1 check (quantity > 0),
  created_at timestamptz not null default now()
);
create index if not exists order_items_order_idx on public.order_items(order_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  amount numeric(10,2) not null check (amount > 0),
  method text not null check (method in ('pix', 'debit', 'credit', 'cash', 'other')),
  created_at timestamptz not null default now()
);
create index if not exists payments_order_idx on public.payments(order_id);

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
    v_court_id := new.court_id;
    v_date := new.date;
    v_start_time := new.start_time;
    v_end_time := new.end_time;
  else
    v_court_id := new.court_id;
    v_date := new.date;
    v_start_time := new.start_time;
    v_end_time := new.end_time;
  end if;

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

-- A reserva é gravada por função transacional; o bloqueio por quadra/dia evita corrida entre usuários.
create or replace function public.save_booking(
  p_booking_id uuid,
  p_court_id uuid,
  p_client_id uuid,
  p_date date,
  p_start_time time,
  p_duration_minutes integer,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_start_minutes integer;
  v_end_minutes integer;
  v_end_time time;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  if p_duration_minutes < 30 or p_duration_minutes % 30 <> 0 then raise exception 'A duração deve ser múltipla de 30 minutos.'; end if;
  v_start_minutes := extract(hour from p_start_time)::integer * 60 + extract(minute from p_start_time)::integer;
  v_end_minutes := v_start_minutes + p_duration_minutes;
  if p_start_time >= time '23:59' or v_end_minutes > 1440 then
    raise exception 'A agenda aceita reservas entre 00:00 e 23:59 do mesmo dia.';
  end if;
  if v_end_minutes = 1440 then
    v_end_time := time '23:59';
  else
    v_end_time := p_start_time + make_interval(mins => p_duration_minutes);
  end if;
  if v_end_time <= p_start_time then
    raise exception 'A reserva deve terminar até 23:59 do mesmo dia.';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_court_id::text), hashtext(p_date::text));
  if exists (
    select 1 from public.bookings b
    where b.court_id = p_court_id and b.date = p_date and b.status = 'confirmed'
      and b.start_time < v_end_time and b.end_time > p_start_time
      and (p_booking_id is null or b.id <> p_booking_id)
    union all
    select 1 from public.games g
    where g.court_id = p_court_id and g.date = p_date
      and g.start_time < v_end_time and g.end_time > p_start_time
  ) then raise exception 'Conflito: este horário já está reservado nesta quadra.'; end if;
  if p_booking_id is null then
    insert into public.bookings(court_id, client_id, date, start_time, end_time, notes, status)
    values (p_court_id, p_client_id, p_date, p_start_time, v_end_time, p_notes, 'confirmed') returning id into v_id;
  else
    update public.bookings set court_id = p_court_id, client_id = p_client_id, date = p_date,
      start_time = p_start_time, end_time = v_end_time, notes = p_notes
    where id = p_booking_id and status = 'confirmed' returning id into v_id;
    if v_id is null then raise exception 'Reserva não encontrada ou já cancelada.'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.save_game_with_responsibles(
  p_game_id uuid,
  p_court_id uuid,
  p_date date,
  p_start_time time,
  p_end_time time,
  p_hours numeric,
  p_price numeric,
  p_responsible_client_ids uuid[],
  p_notes text,
  p_add_to_order boolean
) returns uuid
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_game_id uuid;
  v_order_id uuid;
  v_responsible_ids uuid[] := coalesce(p_responsible_client_ids, '{}'::uuid[]);
  v_primary_client_id uuid;
  v_total_cents bigint;
  v_base_cents bigint;
  v_remainder bigint;
  v_share_cents bigint;
  v_index integer;
  v_count integer;
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  if p_court_id is null then raise exception 'Selecione uma quadra.'; end if;
  if p_hours is null or p_hours <= 0 or p_price is null or p_price < 0
    or p_start_time is null or p_end_time is null or p_end_time <= p_start_time then
    raise exception 'Informe duração, horário e valor válidos.';
  end if;
  if exists (select 1 from unnest(v_responsible_ids) as r(client_id) where r.client_id is null)
    or cardinality(v_responsible_ids) <> (select count(distinct r.client_id) from unnest(v_responsible_ids) as r(client_id)) then
    raise exception 'Selecione cada responsável uma única vez.';
  end if;
  if coalesce(p_add_to_order, false) and cardinality(v_responsible_ids) = 0 then
    raise exception 'Adicione pelo menos um responsável para criar as comandas.';
  end if;

  v_primary_client_id := v_responsible_ids[1];
  if p_game_id is null then
    insert into public.games(court_id, client_id, date, start_time, end_time, hours, price, responsible_client_ids, notes)
    values (p_court_id, v_primary_client_id, p_date, p_start_time, p_end_time, p_hours, p_price, v_responsible_ids, p_notes)
    returning id into v_game_id;
  else
    update public.games
      set court_id = p_court_id, client_id = v_primary_client_id, date = p_date,
          start_time = p_start_time, end_time = p_end_time, hours = p_hours,
          price = p_price, responsible_client_ids = v_responsible_ids, notes = p_notes
      where id = p_game_id
      returning id into v_game_id;
    if v_game_id is null then raise exception 'Jogo não encontrado.'; end if;
  end if;

  if coalesce(p_add_to_order, false) then
    v_count := cardinality(v_responsible_ids);
    v_total_cents := round(p_price * 100)::bigint;
    v_base_cents := v_total_cents / v_count;
    v_remainder := v_total_cents % v_count;
    for v_index in 1..v_count loop
      select o.id into v_order_id from public.orders o
      where o.client_id = v_responsible_ids[v_index] and o.status in ('open', 'partial')
      order by o.created_at desc limit 1;
      if v_order_id is null then
        insert into public.orders(client_id, status) values (v_responsible_ids[v_index], 'open') returning id into v_order_id;
      end if;
      v_share_cents := v_base_cents + case when v_index <= v_remainder then 1 else 0 end;
      insert into public.order_items(order_id, item_type, reference_id, description, unit_price, quantity)
      values (
        v_order_id, 'game', v_game_id,
        format('Rateio do horário · %s · parte %s/%s', to_char(p_date, 'DD/MM/YYYY'), v_index, v_count),
        v_share_cents::numeric / 100, 1
      );
    end loop;
  end if;
  return v_game_id;
end;
$$;
revoke all on function public.save_game_with_responsibles(uuid, uuid, date, time, time, numeric, numeric, uuid[], text, boolean) from public, anon;

create or replace function public.cancel_booking(p_booking_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  update public.bookings set status = 'cancelled' where id = p_booking_id and status = 'confirmed';
  if not found then raise exception 'Reserva não encontrada ou já cancelada.'; end if;
end;
$$;

create or replace function public.register_payment(p_order_id uuid, p_amount numeric, p_method text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_total numeric(10,2);
  v_paid numeric(10,2);
  v_status text;
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  if p_amount <= 0 then raise exception 'O valor deve ser maior que zero.'; end if;
  perform pg_advisory_xact_lock(hashtext(p_order_id::text));
  select coalesce(sum(unit_price * quantity), 0) into v_total from public.order_items where order_id = p_order_id;
  select coalesce(sum(amount), 0) into v_paid from public.payments where order_id = p_order_id;
  if not exists (select 1 from public.orders where id = p_order_id and status in ('open', 'partial')) then
    raise exception 'Comanda não encontrada ou já encerrada.';
  end if;
  if p_amount > v_total - v_paid then raise exception 'O pagamento excede o saldo da comanda.'; end if;
  insert into public.payments(order_id, amount, method) values (p_order_id, p_amount, p_method);
  v_status := case when p_amount + v_paid >= v_total then 'paid' else 'partial' end;
  update public.orders set status = v_status where id = p_order_id;
  return v_status;
end;
$$;

create or replace function public.cancel_order(p_order_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.'; end if;
  update public.orders set status = 'cancelled' where id = p_order_id and status in ('open', 'partial');
  if not found then raise exception 'Comanda não encontrada ou já encerrada.'; end if;
end;
$$;



-- RLS: o clube compartilha os dados somente entre usuários autenticados criados pela equipe.
do $$ declare t text; begin
  foreach t in array array['clients','courts','products','games','orders','order_items','payments','bookings'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

drop policy if exists clients_team_access on public.clients;
create policy clients_team_access on public.clients for all to authenticated using (auth.uid() is not null) with check (auth.uid() is not null);
drop policy if exists courts_team_access on public.courts;
create policy courts_team_access on public.courts for all to authenticated using (auth.uid() is not null) with check (auth.uid() is not null);
drop policy if exists products_team_access on public.products;
create policy products_team_access on public.products for all to authenticated using (auth.uid() is not null) with check (auth.uid() is not null);
drop policy if exists games_team_access on public.games;
create policy games_team_access on public.games for all to authenticated using (auth.uid() is not null) with check (auth.uid() is not null);
drop policy if exists orders_read_team on public.orders;
create policy orders_read_team on public.orders for select to authenticated using (auth.uid() is not null);
drop policy if exists orders_create_team on public.orders;
create policy orders_create_team on public.orders for insert to authenticated with check (auth.uid() is not null and status = 'open');
drop policy if exists orders_delete_team on public.orders;
create policy orders_delete_team on public.orders for delete to authenticated using (auth.uid() is not null);
drop policy if exists order_items_team_access on public.order_items;
drop policy if exists order_items_read_team on public.order_items;
drop policy if exists order_items_insert_open on public.order_items;
drop policy if exists order_items_update_open on public.order_items;
drop policy if exists order_items_delete_open on public.order_items;
create policy order_items_read_team on public.order_items for select to authenticated using (auth.uid() is not null);
create policy order_items_insert_open on public.order_items for insert to authenticated
  with check (auth.uid() is not null and exists (select 1 from public.orders o where o.id = order_id and o.status in ('open', 'partial')));
create policy order_items_update_open on public.order_items for update to authenticated
  using (auth.uid() is not null and exists (select 1 from public.orders o where o.id = order_id and o.status in ('open', 'partial')))
  with check (auth.uid() is not null and exists (select 1 from public.orders o where o.id = order_id and o.status in ('open', 'partial')));
create policy order_items_delete_open on public.order_items for delete to authenticated
  using (auth.uid() is not null and exists (select 1 from public.orders o where o.id = order_id and o.status in ('open', 'partial')));
drop policy if exists payments_read_team on public.payments;
create policy payments_read_team on public.payments for select to authenticated using (auth.uid() is not null);
drop policy if exists bookings_read_team on public.bookings;
create policy bookings_read_team on public.bookings for select to authenticated using (auth.uid() is not null);

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.clients, public.courts, public.products, public.games, public.order_items to authenticated;
grant select, insert, delete on public.orders to authenticated;
grant select on public.bookings, public.payments to authenticated;
grant execute on function public.save_booking(uuid, uuid, uuid, date, time, integer, text) to authenticated;
grant execute on function public.save_game_with_responsibles(uuid, uuid, date, time, time, numeric, numeric, uuid[], text, boolean) to authenticated;
grant execute on function public.cancel_booking(uuid) to authenticated;
grant execute on function public.register_payment(uuid, numeric, text) to authenticated;
grant execute on function public.cancel_order(uuid) to authenticated;

insert into public.courts(name) values ('Quadra 1'), ('Quadra 2'), ('Quadra 3'), ('Quadra 4') on conflict (name) do nothing;
