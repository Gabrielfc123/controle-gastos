-- Install only after the encrypted application and history backfill have been verified.
-- NOT VALID protects new writes immediately while validation scans existing rows separately.
do $$
declare guard record;
begin
  perform pg_catalog.set_config('lock_timeout', '2s', true);

  for guard in select * from (values
    ('expenses', 'name is null and name_sealed is not null and amount is null and amount_sealed is not null
      and category is null and category_sealed is not null and obs is null and payment_description is null'),
    ('incomes', 'name is null and name_sealed is not null and amount is null and amount_sealed is not null
      and (request_fingerprint is null or request_fingerprint_keyed)'),
    ('expense_overrides', 'name is null and amount is null and category is null and obs is null and payment_description is null'),
    ('income_overrides', 'name is null and amount is null'),
    ('expense_cards', 'name is null and name_sealed is not null and name_index is not null'),
    ('expense_payment_changes', 'payment_description is null'),
    ('investment_reports', 'data ? ''sealed'''),
    ('investment_records', 'data ? ''sealed''')
  ) as checks(table_name, predicate)
  loop
    if not exists (
      select from pg_catalog.pg_constraint as constraint_def
      join pg_catalog.pg_class as relation on relation.oid = constraint_def.conrelid
      join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public' and relation.relname = guard.table_name
        and constraint_def.conname = guard.table_name || '_require_financial_encryption'
    ) then
      execute format('alter table public.%I add constraint %I check (%s) not valid',
        guard.table_name, guard.table_name || '_require_financial_encryption', guard.predicate);
    end if;
  end loop;
end;
$$;
