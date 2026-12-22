alter table public.orders alter column client_id drop not null;
alter table public.orders drop constraint if exists orders_client_id_fkey;
alter table public.orders add constraint orders_client_id_fkey foreign key (client_id) references public.clients(id) on delete set null;

create or replace function public.delete_order(p_order_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  if not exists (select 1 from public.orders where id = p_order_id) then raise exception 'Order not found.'; end if;
  delete from public.payments where order_id = p_order_id;
  delete from public.orders where id = p_order_id;
end;
$$;

grant execute on function public.delete_order(uuid) to authenticated;

create or replace function public.delete_client(p_client_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required.'; end if;
  if not exists (select 1 from public.clients where id = p_client_id) then raise exception 'Client not found.'; end if;
  delete from public.clients where id = p_client_id;
end;
$$;

grant execute on function public.delete_client(uuid) to authenticated;

notify pgrst, 'reload schema';
