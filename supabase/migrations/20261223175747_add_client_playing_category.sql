alter table public.clients
  add column if not exists playing_category text;

alter table public.clients
  drop constraint if exists clients_playing_category_check;

alter table public.clients
  add constraint clients_playing_category_check
  check (playing_category is null or playing_category in ('Open', '2', '3', '4', '5', '6', 'Iniciante'));
