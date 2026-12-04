begin;

create table public.expense_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  archived_at timestamptz,
  unique (id, user_id)
);

create unique index expense_cards_owner_name on public.expense_cards (user_id, lower(btrim(name)));

create function public.valid_expense_payment(method text, description text, card uuid)
returns boolean
language sql immutable security invoker set search_path = ''
as $$
  select case
    when method is null then description is null and card is null
    when method in ('credit', 'debit') then description is null and card is not null
    when method = 'other' then card is null and (description is null or char_length(btrim(description)) between 1 and 80)
    when method in ('pix', 'cash', 'boleto', 'transfer') then description is null and card is null
    else false
  end;
$$;

alter table public.expenses
  add column payment_method text,
  add column payment_description text,
  add column card_id uuid,
  add constraint expenses_payment_card_fk foreign key (card_id, user_id) references public.expense_cards (id, user_id),
  add constraint expenses_payment_fields check (
    public.valid_expense_payment(payment_method, payment_description, card_id)
    and (payment_method is null or (is_credit is true) = (payment_method = 'credit'))
  );

alter table public.expense_overrides
  add column payment_method text,
  add column payment_description text,
  add column card_id uuid,
  add constraint expense_overrides_payment_card_fk foreign key (card_id, user_id) references public.expense_cards (id, user_id),
  add constraint expense_overrides_payment_fields check (public.valid_expense_payment(payment_method, payment_description, card_id));

create table public.expense_payment_changes (
  user_id uuid not null,
  expense_id uuid not null,
  month integer not null check (month between 0 and 11),
  year integer not null check (year between 2000 and 2100),
  payment_method text not null,
  payment_description text,
  card_id uuid,
  primary key (expense_id, year, month),
  constraint expense_payment_changes_expense_fk foreign key (expense_id, user_id)
    references public.expenses (id, user_id) on delete cascade,
  constraint expense_payment_changes_card_fk foreign key (card_id, user_id)
    references public.expense_cards (id, user_id),
  constraint expense_payment_changes_fields check (public.valid_expense_payment(payment_method, payment_description, card_id))
);

create index expenses_payment_card_idx on public.expenses (card_id, user_id) where card_id is not null;
create index expense_overrides_payment_card_idx on public.expense_overrides (card_id, user_id) where card_id is not null;
create index expense_payment_changes_card_idx on public.expense_payment_changes (card_id, user_id) where card_id is not null;
create index expense_payment_changes_owner_expense_idx on public.expense_payment_changes (user_id, expense_id);

alter table public.expense_cards enable row level security;
alter table public.expense_payment_changes enable row level security;

revoke all on public.expense_cards, public.expense_payment_changes from public, anon, authenticated;
grant select, insert, update, delete on public.expense_cards to authenticated;
grant select, insert, update on public.expense_payment_changes to authenticated;

create policy expense_cards_owner on public.expense_cards for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy expense_payment_changes_owner on public.expense_payment_changes for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create function public.check_expense_payment_write()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  parent public.expenses;
  selected_card public.expense_cards;
begin
  if tg_table_name = 'expenses' then
    if new.payment_method is not null and new.payment_method <> 'credit' and new.installments > 1 then
      if tg_op = 'INSERT' then
        raise check_violation using message = 'Parcelas exigem pagamento no crédito';
      elsif old.installments is distinct from new.installments or old.spread_installments is distinct from new.spread_installments
        or old.payment_method = 'credit' then
        raise check_violation using message = 'Parcelas exigem pagamento no crédito';
      end if;
    end if;
    if tg_op = 'UPDATE' then
      if old.is_fixed is true and (new.is_credit, new.payment_method, new.payment_description, new.card_id)
        is distinct from (old.is_credit, old.payment_method, old.payment_description, old.card_id) then
        raise check_violation using message = 'Defina o período da troca de pagamento';
      end if;
      if (new.is_fixed, new.year, new.month) is distinct from (old.is_fixed, old.year, old.month)
        and (exists (select from public.expense_payment_changes c where c.user_id = old.user_id and c.expense_id = old.id)
          or exists (select from public.expense_overrides o where o.user_id = old.user_id and o.expense_id = old.id and o.payment_method is not null)) then
        raise check_violation using message = 'O gasto já tem mudanças de pagamento por período';
      end if;
      if (new.user_id, new.payment_method, new.payment_description, new.card_id)
        is not distinct from (old.user_id, old.payment_method, old.payment_description, old.card_id) then
        return new;
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    if (new.user_id, new.expense_id, new.year, new.month, new.payment_method, new.payment_description, new.card_id)
      is not distinct from (old.user_id, old.expense_id, old.year, old.month, old.payment_method, old.payment_description, old.card_id) then
      return new;
    end if;
  end if;

  if new.payment_method is null then return new; end if;

  if tg_table_name <> 'expenses' then
    select e.* into parent from public.expenses e
      where e.id = new.expense_id and e.user_id = new.user_id for share;
    if not found then raise foreign_key_violation using message = 'Gasto não encontrado'; end if;
    if parent.is_fixed is not true or (new.year, new.month) < (parent.year, parent.month) then
      raise check_violation using message = 'Período inválido para gasto fixo';
    end if;
  end if;

  if new.card_id is not null then
    select c.* into selected_card from public.expense_cards c
      where c.id = new.card_id and c.user_id = new.user_id for share;
    if not found then raise foreign_key_violation using message = 'Cartão não encontrado'; end if;
    if selected_card.archived_at is not null then
      raise check_violation using message = 'O cartão está arquivado';
    end if;
  end if;
  return new;
end;
$$;

create trigger expenses_check_payment before insert or update of is_fixed, installments, spread_installments, year, month, is_credit, payment_method, payment_description, card_id, user_id
  on public.expenses for each row execute function public.check_expense_payment_write();
create trigger expense_overrides_check_payment before insert or update of expense_id, year, month, payment_method, payment_description, card_id, user_id
  on public.expense_overrides for each row execute function public.check_expense_payment_write();
create trigger expense_payment_changes_check_write before insert or update
  on public.expense_payment_changes for each row execute function public.check_expense_payment_write();

create function public.set_expense_payment_from(
  target_expense uuid, target_month integer, target_year integer,
  method text, description text, target_card uuid
)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.expense_payment_changes (user_id, expense_id, month, year, payment_method, payment_description, card_id)
    values ((select auth.uid()), target_expense, target_month, target_year, method, description, target_card)
  on conflict (expense_id, year, month) do update
    set payment_method = excluded.payment_method, payment_description = excluded.payment_description, card_id = excluded.card_id;

  update public.expense_overrides
    set payment_method = null, payment_description = null, card_id = null
    where user_id = (select auth.uid()) and expense_id = target_expense
      and year = target_year and month = target_month and payment_method is not null;
end;
$$;

create function public.list_expense_cards()
returns table (id uuid, name text, archived_at timestamptz, in_use boolean)
language sql stable security invoker set search_path = ''
as $$
  select c.id, c.name, c.archived_at,
    exists (select from public.expenses e where e.user_id = c.user_id and e.card_id = c.id)
    or exists (select from public.expense_overrides o where o.user_id = c.user_id and o.card_id = c.id)
    or exists (select from public.expense_payment_changes p where p.user_id = c.user_id and p.card_id = c.id)
  from public.expense_cards c where c.user_id = (select auth.uid());
$$;

revoke execute on function public.check_expense_payment_write() from public, anon;
revoke execute on function public.set_expense_payment_from(uuid, integer, integer, text, text, uuid) from public, anon;
grant execute on function public.set_expense_payment_from(uuid, integer, integer, text, text, uuid) to authenticated;
revoke execute on function public.list_expense_cards() from public, anon;
grant execute on function public.list_expense_cards() to authenticated;

commit;
