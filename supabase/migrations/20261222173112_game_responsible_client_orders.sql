alter table public.games
  add column if not exists responsible_client_ids uuid[] not null default '{}'::uuid[];

drop function if exists public.save_game(uuid, uuid, uuid, date, time, time, numeric, numeric, text[], text, integer, boolean);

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
grant execute on function public.save_game_with_responsibles(uuid, uuid, date, time, time, numeric, numeric, uuid[], text, boolean) to authenticated;
