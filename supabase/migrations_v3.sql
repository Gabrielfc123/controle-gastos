begin;

-- Novas contas recebem todos os dados iniciais na transação de cadastro.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);

  insert into public.categories (user_id, name, color) values
    (new.id, 'Alimentação', '#f97316'), (new.id, 'Moradia', '#8b5cf6'),
    (new.id, 'Transporte', '#3b82f6'), (new.id, 'Saúde', '#10b981'),
    (new.id, 'Lazer / Assinaturas', '#ec4899'), (new.id, 'Educação', '#3b82f6'),
    (new.id, 'Casa', '#14b8a6'), (new.id, 'Outros', '#6b7280');

  insert into public.income_types (user_id, label, behavior, deletable) values
    (new.id, 'Salário / Fixo', 'recurring', false),
    (new.id, 'Investimento', 'recurring', false),
    (new.id, 'Extra / Eventual', 'once', false);

  return new;
end;
$$;

-- Os lançamentos antigos mantêm o cálculo histórico até uma conversão explícita.
alter table public.expenses add column spread_installments boolean not null default false;

alter table public.expenses add constraint expenses_id_user_unique unique (id, user_id);
alter table public.incomes add constraint incomes_id_user_unique unique (id, user_id);
alter table public.income_types add column id_text text generated always as (id::text) stored;
alter table public.income_types add constraint income_types_id_text_user_unique unique (id_text, user_id);

-- Aplicam-se a novas escritas e preservam dados preexistentes para auditoria.
alter table public.incomes add constraint incomes_owned_type_fk
  foreign key (type_id, user_id) references public.income_types (id_text, user_id) not valid;
alter table public.expense_exceptions add constraint expense_exceptions_owned_parent_fk
  foreign key (expense_id, user_id) references public.expenses (id, user_id) on delete cascade not valid;
alter table public.expense_overrides add constraint expense_overrides_owned_parent_fk
  foreign key (expense_id, user_id) references public.expenses (id, user_id) on delete cascade not valid;
alter table public.income_exceptions add constraint income_exceptions_owned_parent_fk
  foreign key (income_id, user_id) references public.incomes (id, user_id) on delete cascade not valid;
alter table public.income_overrides add constraint income_overrides_owned_parent_fk
  foreign key (income_id, user_id) references public.incomes (id, user_id) on delete cascade not valid;

create policy "income_types_only_delete_custom" on public.income_types
  as restrictive for delete to authenticated using (deletable);

grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.expenses, public.incomes,
  public.expense_exceptions, public.expense_overrides, public.income_exceptions,
  public.income_overrides to authenticated;
grant select, insert, delete on public.categories, public.income_types to authenticated;
revoke update on public.income_types from authenticated;

alter table public.expenses add constraint expenses_valid_values check (
  amount > 0 and amount <> 'NaN'::numeric and year between 2000 and 2100 and
  (day is null or day between 1 and 31) and installments between 1 and 360 and
  (not spread_installments or (not is_fixed and amount * 100 >= installments))
) not valid;
alter table public.incomes add constraint incomes_valid_values check (
  amount > 0 and amount <> 'NaN'::numeric and year between 2000 and 2100
) not valid;
alter table public.expense_overrides add constraint expense_overrides_valid_amount check (
  amount is null or (amount > 0 and amount <> 'NaN'::numeric)
) not valid;
alter table public.income_overrides add constraint income_overrides_valid_amount check (
  amount is null or (amount > 0 and amount <> 'NaN'::numeric)
) not valid;
alter table public.categories add constraint categories_hex_color check (color ~ '^#[0-9a-fA-F]{6}$') not valid;

create index expenses_user_year_idx on public.expenses (user_id, year);
create index incomes_user_year_idx on public.incomes (user_id, year);
create index incomes_user_type_idx on public.incomes (user_id, type_id);
create index expense_exceptions_user_year_idx on public.expense_exceptions (user_id, year);
create index expense_overrides_user_year_idx on public.expense_overrides (user_id, year);
create index income_exceptions_user_year_idx on public.income_exceptions (user_id, year);
create index income_overrides_user_year_idx on public.income_overrides (user_id, year);

commit;
