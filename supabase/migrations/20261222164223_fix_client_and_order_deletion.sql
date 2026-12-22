-- Preserve historical activity when a client is removed, and permit permanent
-- deletion of orders with their line items and payment records.
alter table public.orders alter column client_id drop not null;
alter table public.orders drop constraint if exists orders_client_id_fkey;
alter table public.orders
  add constraint orders_client_id_fkey
  foreign key (client_id) references public.clients(id) on delete set null;

alter table public.payments drop constraint if exists payments_order_id_fkey;
alter table public.payments
  add constraint payments_order_id_fkey
  foreign key (order_id) references public.orders(id) on delete cascade;

drop policy if exists orders_delete_team on public.orders;
create policy orders_delete_team on public.orders
  for delete to authenticated
  using (auth.uid() is not null);

grant delete on public.orders to authenticated;
