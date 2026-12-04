begin;

alter table public.investment_records
  drop constraint investment_records_kind_check,
  drop constraint investment_records_check,
  drop constraint investment_record_matches_report,
  add column manual_record_id uuid generated always as (
    case when kind = 'reconciliation' then (data->>'manualRecordId')::uuid end
  ) stored,
  add constraint investment_records_identity unique (id, user_id),
  add constraint investment_manual_record_owner foreign key (manual_record_id, user_id)
    references public.investment_records (id, user_id) on delete cascade,
  add constraint investment_records_kind_check check (kind in ('position', 'income', 'cost', 'reconciliation')),
  add constraint investment_records_data_check check (
    jsonb_typeof(data) = 'object' and octet_length(data::text) <= 4096
    and case when kind = 'reconciliation' then
      investment_private.valid_fields(data, array['reportId','manualRecordId','section','sourceKey'],
        array[]::text[], array[]::text[], array[]::text[]) is true
      and data->>'section' in ('positions','income')
      and length(data->>'sourceKey') between 1 and 160
    else investment_private.valid_record(kind, data) is true end
  ),
  add constraint investment_record_matches_report check (
    (kind in ('cost', 'reconciliation') and report_id is not null and data->>'reportId' = report_id::text
      and (kind <> 'cost' or length(data->>'positionKey') between 1 and 160)
      and (kind <> 'reconciliation' or manual_record_id is not null))
    or (kind in ('position', 'income') and report_id is null)
  );

create unique index investment_reconciliation_manual_once
  on public.investment_records (manual_record_id) where manual_record_id is not null;
create unique index investment_reconciliation_source_once
  on public.investment_records (report_id, (data->>'section'), (data->>'sourceKey')) where kind = 'reconciliation';

create function investment_private.check_reconciliation()
returns trigger language plpgsql set search_path = '' as $$
declare
  section text := new.data->>'section';
  source_key text := new.data->>'sourceKey';
  source jsonb;
  expected_kind text;
begin
  if section = 'positions' then
    expected_kind := 'position';
    select report.data->'positions' into source from public.investment_reports as report
      where report.id = new.report_id and report.user_id = new.user_id
        and report.data->'positions' @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('key', source_key));
  elsif section = 'income' and source_key ~ '^(0|[1-9][0-9]{0,5})$' then
    expected_kind := 'income';
    select report.data->'income'->(source_key::integer) into source from public.investment_reports as report
      where report.id = new.report_id and report.user_id = new.user_id;
  end if;
  if source is null or not exists (
    select from public.investment_records as manual
    where manual.id = (new.data->>'manualRecordId')::uuid
      and manual.user_id = new.user_id and manual.kind = expected_kind
      and (manual.kind <> 'income' or manual.data->>'status' = 'received')
  ) then
    raise foreign_key_violation using message = 'The report row and manual record must belong to the same account';
  end if;
  return new;
end;
$$;
revoke execute on function investment_private.check_reconciliation() from public, anon;
grant execute on function investment_private.check_reconciliation() to authenticated;

create trigger investment_records_validate_reconciliation
  before insert or update of data on public.investment_records
  for each row when (new.kind = 'reconciliation')
  execute function investment_private.check_reconciliation();

commit;
