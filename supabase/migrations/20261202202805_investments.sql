begin;

create schema investment_private;
revoke all on schema investment_private from public, anon;
grant usage on schema investment_private to authenticated;

create function investment_private.valid_date(input text)
returns boolean language plpgsql immutable strict set search_path = '' as $$
begin
  return input ~ '^(20[0-9]{2}|2100)-[0-9]{2}-[0-9]{2}$' and input::date::text = input;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end;
$$;

create function investment_private.valid_fields(item jsonb, texts text[], amounts text[], decimals text[], extras text[])
returns boolean language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_typeof(item) = 'object'
    and item ?& (texts || amounts || decimals)
    and item - (texts || amounts || decimals || extras) = '{}'::jsonb
    and not exists (
      select from pg_catalog.unnest(texts) as field
      where pg_catalog.jsonb_typeof(item->field) <> 'string'
        or pg_catalog.length(pg_catalog.btrim(item->>field)) not between 1 and 220
    )
    and not exists (
      select from pg_catalog.unnest(amounts) as field
      where pg_catalog.jsonb_typeof(item->field) <> 'number' or item->>field !~ '^[0-9]{1,12}$'
    )
    and not exists (
      select from pg_catalog.unnest(decimals) as field
      where pg_catalog.jsonb_typeof(item->field) <> 'number' or item->>field !~ '^[0-9]{1,11}(\.[0-9]{1,8})?$'
    )
$$;

create function investment_private.valid_report(report jsonb, period text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare item jsonb;
begin
  if pg_catalog.jsonb_typeof(report->'positions') is distinct from 'array'
    or pg_catalog.jsonb_typeof(report->'income') is distinct from 'array'
    or pg_catalog.jsonb_typeof(report->'trades') is distinct from 'array' then
    return false;
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(report->'positions') loop
    if not investment_private.valid_fields(item, array['key','symbol','name','kind','institution'],
      array['valueCents'], array['quantity'], array['maturity'])
      or pg_catalog.length(item->>'key') > 160
      or (item ? 'maturity' and investment_private.valid_date(item->>'maturity') is not true) then
      return false;
    end if;
  end loop;
  if (select count(distinct value->>'key') from pg_catalog.jsonb_array_elements(report->'positions'))
    <> pg_catalog.jsonb_array_length(report->'positions') then return false; end if;
  for item in select value from pg_catalog.jsonb_array_elements(report->'income') loop
    if not investment_private.valid_fields(item, array['symbol','name','institution','date','type'],
      array['valueCents'], array['quantity'], array[]::text[])
      or investment_private.valid_date(item->>'date') is not true
      or pg_catalog.left(item->>'date',7) <> period then return false; end if;
  end loop;
  for item in select value from pg_catalog.jsonb_array_elements(report->'trades') loop
    if not investment_private.valid_fields(item, array['symbol','originalCode','institution','date'],
      array['buyPriceCents','sellPriceCents'], array['buyQuantity','sellQuantity'], array[]::text[])
      or investment_private.valid_date(item->>'date') is not true
      or pg_catalog.left(item->>'date',7) <> period then return false; end if;
  end loop;
  return true;
end;
$$;

create function investment_private.valid_record(kind text, item jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case kind
  when 'cost' then investment_private.valid_fields(item,array['reportId','positionKey'],array['valueCents'],array[]::text[],array[]::text[])
  when 'income' then
    investment_private.valid_fields(item,array['symbol','date','type','status'],array['valueCents'],array[]::text[],array[]::text[])
    and investment_private.valid_date(item->>'date') is true
    and item->>'status' in ('received','expected')
  when 'position' then
    investment_private.valid_fields(item,array['kind','symbol','date','institution'],array['valueCents'],array['quantity'],
      array['currency','nativeValue','fxDate','maturity','costCents'])
    and investment_private.valid_date(item->>'date') is true
    and (not item ? 'maturity' or investment_private.valid_date(item->>'maturity') is true)
    and (not item ? 'costCents' or (pg_catalog.jsonb_typeof(item->'costCents') = 'number' and item->>'costCents' ~ '^[0-9]{1,12}$'))
    and (not item ?| array['currency','nativeValue','fxDate'] or (
      item ?& array['currency','nativeValue','fxDate']
      and item->>'currency' ~ '^[A-Z]{3}$'
      and pg_catalog.jsonb_typeof(item->'nativeValue') = 'number'
      and investment_private.valid_date(item->>'fxDate') is true
      and item->>'fxDate' <= item->>'date'
    ))
  else false end
$$;

create table public.investment_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  period text not null check (period ~ '^(20[0-9]{2}|2100)-(0[1-9]|1[0-2])$'),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  data jsonb not null check (
    jsonb_typeof(data) = 'object'
    and data ?& array['period', 'positions', 'income', 'trades']
    and data - array['period', 'positions', 'income', 'trades'] = '{}'::jsonb
    and data->>'period' = period
    and jsonb_typeof(data->'positions') = 'array'
    and jsonb_typeof(data->'income') = 'array'
    and jsonb_typeof(data->'trades') = 'array'
    and octet_length(data::text) <= 160000
    and investment_private.valid_report(data, period) is true
  ),
  created_at timestamptz not null default now(),
  unique (user_id, period),
  unique (id, user_id)
);

create table public.investment_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  report_id uuid,
  kind text not null check (kind in ('position', 'income', 'cost')),
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 4096
    and investment_private.valid_record(kind, data) is true),
  created_at timestamptz not null default now(),
  constraint investment_cost_owns_report foreign key (report_id, user_id)
    references public.investment_reports (id, user_id) on delete cascade,
  constraint investment_record_matches_report check (
    (kind = 'cost' and report_id is not null and data ?& array['reportId', 'positionKey', 'valueCents']
     and data->>'reportId' = report_id::text and length(data->>'positionKey') between 1 and 160)
    or (kind in ('position', 'income') and report_id is null and data ?& array['symbol', 'date', 'valueCents'])
  )
);

create index investment_reports_owner_id on public.investment_reports (user_id, id);
create index investment_records_owner_id on public.investment_records (user_id, id);
create unique index investment_records_cost_once
  on public.investment_records (report_id, user_id, (data->>'positionKey')) where kind = 'cost';

create function investment_private.check_cost_position()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind = 'cost' and not exists (
    select from public.investment_reports as report
    where report.id = new.report_id and report.user_id = new.user_id
      and report.data->'positions' @> pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('key', new.data->>'positionKey'))
  ) then
    raise foreign_key_violation using message = 'Position does not exist in the selected report';
  end if;
  return new;
end;
$$;
create trigger investment_records_validate_cost
  before insert or update of data on public.investment_records
  for each row execute function investment_private.check_cost_position();

revoke execute on all functions in schema investment_private from public, anon;
grant execute on all functions in schema investment_private to authenticated;

alter table public.investment_reports enable row level security;
alter table public.investment_records enable row level security;

create policy investment_reports_select on public.investment_reports
  for select to authenticated using ((select auth.uid()) = user_id);
create policy investment_reports_insert on public.investment_reports
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy investment_reports_delete on public.investment_reports
  for delete to authenticated using ((select auth.uid()) = user_id);
create policy investment_records_owner on public.investment_records
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.investment_reports, public.investment_records from public, anon, authenticated;
grant select, delete on public.investment_reports, public.investment_records to authenticated;
grant insert (period, fingerprint, data) on public.investment_reports to authenticated;
grant insert (report_id, kind, data), update (data) on public.investment_records to authenticated;

commit;
