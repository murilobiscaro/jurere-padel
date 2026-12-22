-- Preserve orders and payments while allowing a client record to be removed.
alter table public.orders alter column client_id drop not null;
alter table public.orders drop constraint if exists orders_client_id_fkey;
alter table public.orders
  add constraint orders_client_id_fkey
  foreign key (client_id) references public.clients(id) on delete set null;
