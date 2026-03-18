-- ============================================================
-- Controle de Gastos — Migrations SQL
-- Rodar no SQL Editor do painel do Supabase
-- ============================================================

-- Habilitar extensão UUID
create extension if not exists "uuid-ossp";

-- ============================================================
-- TABELAS
-- ============================================================

-- Perfil do usuário (espelho do auth.users)
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  email text not null,
  created_at timestamptz default now()
);

-- Categorias de gastos (por usuário)
create table if not exists public.categories (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  name text not null,
  color text not null default '#6b7280',
  created_at timestamptz default now()
);

-- Tipos de receita (por usuário)
create table if not exists public.income_types (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  label text not null,
  behavior text not null check (behavior in ('recurring', 'once')),
  deletable boolean default true,
  created_at timestamptz default now()
);

-- Receitas
create table if not exists public.incomes (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  name text not null,
  amount numeric(12,2) not null,
  type_id text not null,
  month integer not null check (month >= 0 and month <= 11),
  year integer not null,
  created_at timestamptz default now()
);

-- Gastos
create table if not exists public.expenses (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users on delete cascade not null,
  name text not null,
  amount numeric(12,2) not null,
  category text not null,
  is_fixed boolean default false,
  is_credit boolean default false,
  installments integer default 1,
  day integer,
  month integer not null check (month >= 0 and month <= 11),
  year integer not null,
  obs text default '',
  created_at timestamptz default now()
);

-- ============================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================

alter table public.profiles      enable row level security;
alter table public.categories    enable row level security;
alter table public.income_types  enable row level security;
alter table public.incomes       enable row level security;
alter table public.expenses      enable row level security;

-- Profiles
create policy "profiles_select" on public.profiles
  for select using (auth.uid() = id);

create policy "profiles_insert" on public.profiles
  for insert with check (auth.uid() = id);

-- Categories
create policy "categories_all" on public.categories
  for all using (auth.uid() = user_id);

-- Income types
create policy "income_types_all" on public.income_types
  for all using (auth.uid() = user_id);

-- Incomes
create policy "incomes_all" on public.incomes
  for all using (auth.uid() = user_id);

-- Expenses
create policy "expenses_all" on public.expenses
  for all using (auth.uid() = user_id);

-- ============================================================
-- TRIGGER: criar perfil ao registrar usuário
-- ============================================================

create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email);
  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
