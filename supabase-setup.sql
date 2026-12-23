-- ============================================================================
-- OPCIONAL: Script SQL apenas caso prefira usar SUPABASE em vez de Upstash Redis
-- (Se usar o Upstash Redis na aba Storage da Vercel, NÃO precisa rodar nenhum SQL!)
-- ============================================================================

create table if not exists public.ramos_products (
  id text primary key,
  sort_order bigint not null default 0,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists ramos_products_sort_idx
  on public.ramos_products (sort_order asc);

create table if not exists public.ramos_meta (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
