-- ============================================================
-- Controle de Gastos — Migrations v2
-- Rodar no SQL Editor do painel do Supabase após migrations.sql
-- ============================================================

-- ============================================================
-- TABELA: expense_exceptions
-- Marca que um gasto fixo NÃO deve aparecer em um mês específico
-- ============================================================
create table if not exists public.expense_exceptions (
  id         uuid default uuid_generate_v4() primary key,
  user_id    uuid references auth.users on delete cascade not null,
  expense_id uuid references public.expenses on delete cascade not null,
  month      integer not null check (month >= 0 and month <= 11),
  year       integer not null,
  created_at timestamptz default now(),
  unique (expense_id, month, year)
);

-- ============================================================
-- TABELA: expense_overrides
-- Substitui os dados de um gasto fixo em um mês específico
-- ============================================================
create table if not exists public.expense_overrides (
  id         uuid default uuid_generate_v4() primary key,
  user_id    uuid references auth.users on delete cascade not null,
  expense_id uuid references public.expenses on delete cascade not null,
  month      integer not null check (month >= 0 and month <= 11),
  year       integer not null,
  name       text,
  amount     numeric(12,2),
  category   text,
  day        integer,
  obs        text,
  created_at timestamptz default now(),
  unique (expense_id, month, year)
);

-- ============================================================
-- TABELA: income_exceptions
-- Marca que uma receita recorrente NÃO deve aparecer em um mês
-- ============================================================
create table if not exists public.income_exceptions (
  id         uuid default uuid_generate_v4() primary key,
  user_id    uuid references auth.users on delete cascade not null,
  income_id  uuid references public.incomes on delete cascade not null,
  month      integer not null check (month >= 0 and month <= 11),
  year       integer not null,
  created_at timestamptz default now(),
  unique (income_id, month, year)
);

-- ============================================================
-- TABELA: income_overrides
-- Substitui os dados de uma receita recorrente em um mês
-- ============================================================
create table if not exists public.income_overrides (
  id        uuid default uuid_generate_v4() primary key,
  user_id   uuid references auth.users on delete cascade not null,
  income_id uuid references public.incomes on delete cascade not null,
  month     integer not null check (month >= 0 and month <= 11),
  year      integer not null,
  name      text,
  amount    numeric(12,2),
  created_at timestamptz default now(),
  unique (income_id, month, year)
);

-- ============================================================
-- RLS
-- ============================================================
alter table public.expense_exceptions enable row level security;
alter table public.expense_overrides  enable row level security;
alter table public.income_exceptions  enable row level security;
alter table public.income_overrides   enable row level security;

create policy "expense_exceptions_all" on public.expense_exceptions
  for all using (auth.uid() = user_id);

create policy "expense_overrides_all" on public.expense_overrides
  for all using (auth.uid() = user_id);

create policy "income_exceptions_all" on public.income_exceptions
  for all using (auth.uid() = user_id);

create policy "income_overrides_all" on public.income_overrides
  for all using (auth.uid() = user_id);
