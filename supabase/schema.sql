-- Esquema inicial do Jurere Padel. Execute no SQL Editor do Supabase.
-- O acesso do aplicativo exige um usuário autenticado. Não habilite cadastro público.
create extension if not exists pgcrypto;

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  phone text,
  notes text,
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
  order_id uuid not null references public.orders(id) on delete restrict,
  amount numeric(10,2) not null check (amount > 0),
  method text not null check (method in ('pix', 'debit', 'credit', 'cash', 'other')),
  created_at timestamptz not null default now()
);
create index if not exists payments_order_idx on public.payments(order_id);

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

create or replace function public.delete_order(p_order_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  if not exists (select 1 from public.orders where id = p_order_id) then
    raise exception 'Order not found.';
  end if;
  delete from public.payments where order_id = p_order_id;
  delete from public.orders where id = p_order_id;
end;
$$;

create or replace function public.delete_client(p_client_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'Client not found.';
  end if;
  delete from public.clients where id = p_client_id;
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
grant select, insert on public.orders to authenticated;
grant select on public.bookings, public.payments to authenticated;
grant execute on function public.save_booking(uuid, uuid, uuid, date, time, integer, text) to authenticated;
grant execute on function public.cancel_booking(uuid) to authenticated;
grant execute on function public.register_payment(uuid, numeric, text) to authenticated;
grant execute on function public.cancel_order(uuid) to authenticated;
grant execute on function public.delete_order(uuid) to authenticated;
grant execute on function public.delete_client(uuid) to authenticated;

insert into public.courts(name) values ('Quadra 1'), ('Quadra 2'), ('Quadra 3'), ('Quadra 4') on conflict (name) do nothing;
