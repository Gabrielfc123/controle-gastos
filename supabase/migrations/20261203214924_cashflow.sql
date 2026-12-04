begin;

alter table public.expenses add column installment_end_year integer generated always as (
  case when spread_installments and is_fixed is not true and installments > 1
    then (year * 12 + month + installments - 1) / 12
  end
) stored;

create index expenses_owner_installment_end on public.expenses (user_id, installment_end_year, year)
  where spread_installments and installments > 1;

alter table public.incomes
  add column request_key uuid,
  add column request_fingerprint text,
  add constraint incomes_request_identity check (
    (request_key is null and request_fingerprint is null)
    or (request_key is not null and request_fingerprint is not null and request_fingerprint ~ '^[a-f0-9]{64}$')
  );

create unique index incomes_owner_request_once on public.incomes (user_id, request_key)
  where request_key is not null;

create function public.cashflow_incomes_for_year(target_year integer)
returns setof public.incomes
language sql stable security invoker set search_path = ''
as $$
  select income.*
  from public.incomes as income
  where target_year between 2000 and 2100
    and income.user_id = (select auth.uid())
    and (
      income.year = target_year
      or (
        income.year < target_year
        and exists (
          select 1
          from public.income_types as income_type
          where income_type.user_id = income.user_id
            and income_type.id_text = income.type_id
            and income_type.behavior = 'recurring'
        )
      )
    );
$$;

revoke execute on function public.cashflow_incomes_for_year(integer) from public, anon;
grant execute on function public.cashflow_incomes_for_year(integer) to authenticated;

commit;
