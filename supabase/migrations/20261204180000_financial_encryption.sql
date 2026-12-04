begin;

set local lock_timeout = '5s';

-- The application keeps the keys. These checks only recognize the envelope and
-- guard the relational metadata that the database needs to route and link rows.
create function investment_private.sealed_value(value text, max_length integer)
returns boolean
language sql immutable strict set search_path = ''
as $$
  select length(value) <= max_length
    and value ~ '^v[1-9][0-9]{0,3}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$';
$$;

alter table public.expenses
  alter column name drop not null,
  alter column amount drop not null,
  alter column category drop not null,
  drop constraint expenses_valid_values,
  add column name_sealed text,
  add column amount_sealed text,
  add column category_sealed text,
  add column obs_sealed text,
  add column payment_description_sealed text,
  add constraint expenses_valid_values check (
    (amount is null or (amount > 0 and amount <> 'NaN'::numeric)) and year between 2000 and 2100
    and (day is null or day between 1 and 31) and installments between 1 and 360
    and (not spread_installments or (not is_fixed and (amount is null or amount * 100 >= installments)))
  ) not valid,
  add constraint expenses_sealed_fields check (
    num_nonnulls(name, name_sealed) = 1 and num_nonnulls(amount, amount_sealed) = 1
    and num_nonnulls(category, category_sealed) = 1 and num_nonnulls(obs, obs_sealed) <= 1
    and num_nonnulls(payment_description, payment_description_sealed) <= 1
    and (name_sealed is null or investment_private.sealed_value(name_sealed, 10000))
    and (amount_sealed is null or investment_private.sealed_value(amount_sealed, 10000))
    and (category_sealed is null or investment_private.sealed_value(category_sealed, 10000))
    and (obs_sealed is null or investment_private.sealed_value(obs_sealed, 10000))
    and (payment_description_sealed is null or (payment_method is not distinct from 'other'
      and investment_private.sealed_value(payment_description_sealed, 10000)))
  );

alter table public.incomes
  alter column name drop not null,
  alter column amount drop not null,
  drop constraint incomes_valid_values,
  add column name_sealed text,
  add column amount_sealed text,
  add column request_fingerprint_keyed boolean not null default false,
  add constraint incomes_valid_values check (
    (amount is null or (amount > 0 and amount <> 'NaN'::numeric)) and year between 2000 and 2100
  ) not valid,
  add constraint incomes_sealed_fields check (
    num_nonnulls(name, name_sealed) = 1 and num_nonnulls(amount, amount_sealed) = 1
    and (name_sealed is null or investment_private.sealed_value(name_sealed, 10000))
    and (amount_sealed is null or investment_private.sealed_value(amount_sealed, 10000))
    and (not request_fingerprint_keyed or request_fingerprint is not null)
  );

alter table public.expense_overrides
  add column name_sealed text,
  add column amount_sealed text,
  add column category_sealed text,
  add column obs_sealed text,
  add column payment_description_sealed text,
  add constraint expense_overrides_sealed_fields check (
    num_nonnulls(name, name_sealed) <= 1 and num_nonnulls(amount, amount_sealed) <= 1
    and num_nonnulls(category, category_sealed) <= 1 and num_nonnulls(obs, obs_sealed) <= 1
    and num_nonnulls(payment_description, payment_description_sealed) <= 1
    and (name_sealed is null or investment_private.sealed_value(name_sealed, 10000))
    and (amount_sealed is null or investment_private.sealed_value(amount_sealed, 10000))
    and (category_sealed is null or investment_private.sealed_value(category_sealed, 10000))
    and (obs_sealed is null or investment_private.sealed_value(obs_sealed, 10000))
    and (payment_description_sealed is null or (payment_method is not distinct from 'other'
      and investment_private.sealed_value(payment_description_sealed, 10000)))
  );

alter table public.income_overrides
  add column name_sealed text,
  add column amount_sealed text,
  add constraint income_overrides_sealed_fields check (
    num_nonnulls(name, name_sealed) <= 1 and num_nonnulls(amount, amount_sealed) <= 1
    and (name_sealed is null or investment_private.sealed_value(name_sealed, 10000))
    and (amount_sealed is null or investment_private.sealed_value(amount_sealed, 10000))
  );

alter table public.expense_payment_changes
  add column payment_description_sealed text,
  add constraint expense_payment_changes_sealed_fields check (
    num_nonnulls(payment_description, payment_description_sealed) <= 1
    and (payment_description_sealed is null or (payment_method = 'other'
      and investment_private.sealed_value(payment_description_sealed, 10000)))
  );

alter table public.expense_cards
  alter column name drop not null,
  add column name_sealed text,
  add column name_index text,
  add constraint expense_cards_sealed_fields check (
    num_nonnulls(name, name_sealed) = 1 and (name_sealed is null) = (name_index is null)
    and (name_sealed is null or investment_private.sealed_value(name_sealed, 10000))
    and (name_index is null or name_index ~ '^[a-f0-9]{64}$')
  );

create unique index expense_cards_owner_name_index on public.expense_cards (user_id, name_index)
  where name_index is not null;

create function investment_private.bump_financial_revision()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.financial_revision := gen_random_uuid();
  return new;
end;
$$;

-- A constant is a metadata-only add for existing rows. New or modified rows get
-- random revisions. Backfill guards by row identity and the revision it read.
do $$
declare target regclass;
begin
  foreach target in array array['public.expenses'::regclass, 'public.incomes'::regclass,
    'public.expense_overrides'::regclass, 'public.income_overrides'::regclass,
    'public.expense_payment_changes'::regclass, 'public.expense_cards'::regclass,
    'public.investment_reports'::regclass, 'public.investment_records'::regclass] loop
    execute format('alter table %s add column financial_revision uuid not null default %L::uuid',
      target, '00000000-0000-0000-0000-000000000000');
    execute format('alter table %s alter column financial_revision set default gen_random_uuid()', target);
    execute format('create trigger bump_financial_revision before update on %s for each row
      execute function investment_private.bump_financial_revision()', target);
  end loop;
end;
$$;

create or replace function public.check_expense_payment_write()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  parent public.expenses;
  selected_card public.expense_cards;
  description_changed boolean;
begin
  if tg_op = 'UPDATE' then
    description_changed := (new.payment_description, new.payment_description_sealed)
      is distinct from (old.payment_description, old.payment_description_sealed);
    -- Moving an existing description into its envelope leaves the scheduled payment in place.
    if old.payment_description is not null and old.payment_description_sealed is null
      and new.payment_description is null and new.payment_description_sealed is not null then
      description_changed := false;
    end if;
  end if;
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
      if old.is_fixed is true and (description_changed or (new.is_credit, new.payment_method, new.card_id)
        is distinct from (old.is_credit, old.payment_method, old.card_id)) then
        raise check_violation using message = 'Defina o período da troca de pagamento';
      end if;
      if (new.is_fixed, new.year, new.month) is distinct from (old.is_fixed, old.year, old.month)
        and (exists (select from public.expense_payment_changes c where c.user_id = old.user_id and c.expense_id = old.id)
          or exists (select from public.expense_overrides o where o.user_id = old.user_id and o.expense_id = old.id and o.payment_method is not null)) then
        raise check_violation using message = 'O gasto já tem mudanças de pagamento por período';
      end if;
      if not description_changed and (new.user_id, new.payment_method, new.card_id)
        is not distinct from (old.user_id, old.payment_method, old.card_id) then
        return new;
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    if not description_changed and (new.user_id, new.expense_id, new.year, new.month, new.payment_method, new.card_id)
      is not distinct from (old.user_id, old.expense_id, old.year, old.month, old.payment_method, old.card_id) then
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

drop trigger expenses_check_payment on public.expenses;
drop trigger expense_overrides_check_payment on public.expense_overrides;
create trigger expenses_check_payment before insert or update of is_fixed, installments, spread_installments, year, month,
  is_credit, payment_method, payment_description, payment_description_sealed, card_id, user_id on public.expenses
  for each row execute function public.check_expense_payment_write();
create trigger expense_overrides_check_payment before insert or update of expense_id, year, month, payment_method,
  payment_description, payment_description_sealed, card_id, user_id on public.expense_overrides
  for each row execute function public.check_expense_payment_write();

create function investment_private.set_expense_payment(
  target_expense uuid, target_month integer, target_year integer,
  method text, description text, sealed_description text, target_card uuid
)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.expense_payment_changes
    (user_id, expense_id, month, year, payment_method, payment_description, payment_description_sealed, card_id)
  values ((select auth.uid()), target_expense, target_month, target_year, method, description, sealed_description, target_card)
  on conflict (expense_id, year, month) do update set
    payment_method = excluded.payment_method, payment_description = excluded.payment_description,
    payment_description_sealed = excluded.payment_description_sealed, card_id = excluded.card_id;

  update public.expense_overrides
    set payment_method = null, payment_description = null, payment_description_sealed = null, card_id = null
    where user_id = (select auth.uid()) and expense_id = target_expense
      and year = target_year and month = target_month and payment_method is not null;
end;
$$;

create or replace function public.set_expense_payment_from(
  target_expense uuid, target_month integer, target_year integer,
  method text, description text, target_card uuid
)
returns void
language sql security invoker set search_path = ''
as $$
  select investment_private.set_expense_payment(target_expense, target_month, target_year,
    method, description, null, target_card);
$$;

create function public.set_sealed_expense_payment_from(
  target_expense uuid, target_month integer, target_year integer,
  method text, sealed_description text, target_card uuid
)
returns void
language sql security invoker set search_path = ''
as $$
  select investment_private.set_expense_payment(target_expense, target_month, target_year,
    method, null, sealed_description, target_card);
$$;

create function public.list_sealed_expense_cards()
returns table (id uuid, name text, name_sealed text, archived_at timestamptz, in_use boolean)
language sql stable security invoker set search_path = ''
as $$
  select old.id, old.name, c.name_sealed, old.archived_at, old.in_use
  from public.list_expense_cards() old join public.expense_cards c on c.id = old.id
  where c.user_id = (select auth.uid());
$$;

revoke execute on function public.set_sealed_expense_payment_from(uuid, integer, integer, text, text, uuid),
  public.list_sealed_expense_cards() from public, anon;
grant execute on function public.set_sealed_expense_payment_from(uuid, integer, integer, text, text, uuid),
  public.list_sealed_expense_cards() to authenticated;

-- The report body is sealed. Counts and opaque row ordinals retain the cost
-- and reconciliation constraints without exposing symbols, amounts or brokers.
alter table public.investment_reports
  drop constraint investment_reports_check,
  add constraint investment_reports_data_check check ((
    case when data ? 'sealed' then
      jsonb_typeof(data) = 'object'
      and data - array['sealed', 'positionCount', 'incomeCount'] = '{}'::jsonb
      and jsonb_typeof(data->'sealed') = 'string'
      and investment_private.sealed_value(data->>'sealed', 240000)
      and jsonb_typeof(data->'positionCount') = 'number' and data->>'positionCount' ~ '^(0|[1-9][0-9]{0,5})$'
      and jsonb_typeof(data->'incomeCount') = 'number' and data->>'incomeCount' ~ '^(0|[1-9][0-9]{0,5})$'
    else
      jsonb_typeof(data) = 'object'
      and data ?& array['period', 'positions', 'income', 'trades']
      and data - array['period', 'positions', 'income', 'trades'] = '{}'::jsonb
      and data->>'period' = period
      and jsonb_typeof(data->'positions') = 'array'
      and jsonb_typeof(data->'income') = 'array'
      and jsonb_typeof(data->'trades') = 'array'
      and octet_length(data::text) <= 160000
      and investment_private.valid_report(data, period)
    end
  ) is true);

alter table public.investment_records
  drop constraint investment_records_data_check,
  add column source_slot integer,
  add constraint investment_records_data_check check ((
    jsonb_typeof(data) = 'object' and case when data ? 'sealed' then
      jsonb_typeof(data->'sealed') = 'string' and investment_private.sealed_value(data->>'sealed', 12000)
      and case kind
        when 'position' then data - 'sealed' = '{}'::jsonb
        when 'income' then data - array['sealed', 'status'] = '{}'::jsonb
          and data->>'status' in ('received', 'expected')
        when 'cost' then data - array['sealed', 'reportId', 'positionKey'] = '{}'::jsonb
          and jsonb_typeof(data->'reportId') = 'string' and jsonb_typeof(data->'positionKey') = 'string'
          and data->>'positionKey' ~ '^(0|[1-9][0-9]{0,5})$'
        when 'reconciliation' then data - array['sealed', 'reportId', 'manualRecordId', 'section', 'sourceKey'] = '{}'::jsonb
          and jsonb_typeof(data->'reportId') = 'string' and jsonb_typeof(data->'manualRecordId') = 'string'
          and data->>'section' in ('positions', 'income') and jsonb_typeof(data->'sourceKey') = 'string'
          and data->>'sourceKey' ~ '^(0|[1-9][0-9]{0,5})$'
        else false end
    else
      octet_length(data::text) <= 4096
      and case when kind = 'reconciliation' then
        investment_private.valid_fields(data, array['reportId','manualRecordId','section','sourceKey'],
          array[]::text[], array[]::text[], array[]::text[])
        and data->>'section' in ('positions','income')
        and length(data->>'sourceKey') between 1 and 160
      else investment_private.valid_record(kind, data) end
    end
  ) is true);

drop trigger investment_records_validate_cost on public.investment_records;
drop trigger investment_records_validate_reconciliation on public.investment_records;

create function investment_private.set_record_source_slot()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  section text;
  source_key text;
  report_data jsonb;
  section_size integer;
  expected_kind text;
begin
  if new.kind not in ('cost', 'reconciliation') then
    new.source_slot := null;
    return new;
  end if;

  section := case when new.kind = 'cost' then 'positions' else new.data->>'section' end;
  source_key := case when new.kind = 'cost' then new.data->>'positionKey' else new.data->>'sourceKey' end;
  new.source_slot := null;
  select report.data into report_data from public.investment_reports report
    where report.id = new.report_id and report.user_id = new.user_id;

  if section in ('positions', 'income') and report_data is not null then
    if report_data ? 'sealed' then
      section_size := (report_data->>(case section when 'positions' then 'positionCount' else 'incomeCount' end))::integer;
    else
      section_size := jsonb_array_length(report_data->section);
    end if;

    if (new.data ? 'sealed') or section = 'income' then
      if source_key ~ '^(0|[1-9][0-9]{0,5})$' then new.source_slot := source_key::integer; end if;
    elsif not (report_data ? 'sealed') then
      select (ordinal - 1)::integer into new.source_slot
      from jsonb_array_elements(report_data->section) with ordinality as entry(item, ordinal)
      where item->>'key' = source_key;
    elsif tg_op = 'UPDATE' then
      -- An old write can leave a preexisting clear link in place while its report is already sealed.
      if (old.report_id, old.user_id, old.kind) = (new.report_id, new.user_id, new.kind)
        and not (old.data ? 'sealed')
        and (case when old.kind = 'cost' then old.data->>'positionKey' else old.data->>'sourceKey' end) = source_key
        and (old.kind = 'cost' or old.data->>'section' = section) then
        new.source_slot := old.source_slot;
      end if;
    end if;
  end if;

  if new.source_slot is null or section_size is null or new.source_slot >= section_size then
    if new.kind = 'cost' then
      raise foreign_key_violation using message = 'Position does not exist in the selected report';
    end if;
    raise foreign_key_violation using message = 'The report row and manual record must belong to the same account';
  end if;

  if new.kind = 'reconciliation' then
    if tg_op = 'UPDATE' then
      -- A past match can still exist if a received provento was subsequently edited.
      -- Updating its storage representation does not create a new match.
      if (old.report_id, old.user_id, old.kind, old.source_slot,
        old.data->>'manualRecordId', old.data->>'section') is not distinct from
        (new.report_id, new.user_id, new.kind, new.source_slot, new.data->>'manualRecordId', section) then
        return new;
      end if;
    end if;
    expected_kind := case section when 'positions' then 'position' else 'income' end;
    if not exists (
      select from public.investment_records manual
      where manual.id = (new.data->>'manualRecordId')::uuid
        and manual.user_id = new.user_id and manual.kind = expected_kind
        and (manual.kind <> 'income' or manual.data->>'status' = 'received')
    ) then
      raise foreign_key_violation using message = 'The report row and manual record must belong to the same account';
    end if;
  end if;
  return new;
end;
$$;

create trigger investment_records_validate_source_slot
  before insert or update of data, report_id, user_id, kind on public.investment_records
  for each row execute function investment_private.set_record_source_slot();

-- Initialize the slot while old report rows still contain the source key.
update public.investment_records record set source_slot = (record.data->>'sourceKey')::integer
where record.kind = 'reconciliation' and record.data->>'section' = 'income';
update public.investment_records record set source_slot = (source.ordinal - 1)::integer
from public.investment_reports report,
  lateral jsonb_array_elements(report.data->'positions') with ordinality as source(item, ordinal)
where record.report_id = report.id and record.user_id = report.user_id
  and ((record.kind = 'cost' and source.item->>'key' = record.data->>'positionKey')
    or (record.kind = 'reconciliation' and record.data->>'section' = 'positions'
      and source.item->>'key' = record.data->>'sourceKey'));
alter table public.investment_records add constraint investment_records_source_slot_check check (
  (kind in ('cost', 'reconciliation') and source_slot >= 0 and source_slot is not null)
  or (kind in ('position', 'income') and source_slot is null)
);

drop index public.investment_records_cost_once;
drop index public.investment_reconciliation_source_once;
create unique index investment_records_cost_once
  on public.investment_records (report_id, user_id, source_slot) where kind = 'cost';
create unique index investment_reconciliation_source_once
  on public.investment_records (report_id, (data->>'section'), source_slot) where kind = 'reconciliation';

grant insert (id) on public.investment_reports, public.investment_records to authenticated;

commit;
