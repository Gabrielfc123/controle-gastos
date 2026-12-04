begin;

alter table public.categories add column position integer check (position > 0);
revoke update on public.categories from public, anon, authenticated;
grant update (position) on public.categories to authenticated;

create function public.reorder_categories(category_ids uuid[])
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise insufficient_privilege;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 41));

  if category_ids is null or cardinality(category_ids) > 10000
    or cardinality(category_ids) <> (select count(*) from public.categories where user_id = owner_id)
    or cardinality(category_ids) <> (
      select count(distinct id) from public.categories where user_id = owner_id and id = any(category_ids)
    ) then
    raise invalid_parameter_value using message = 'Category list does not match the current account';
  end if;

  update public.categories as category
  set position = ordered.position
  from unnest(category_ids) with ordinality as ordered(id, position)
  where category.id = ordered.id and category.user_id = owner_id;
end;
$$;

revoke execute on function public.reorder_categories(uuid[]) from public, anon;
grant execute on function public.reorder_categories(uuid[]) to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

alter table public.incomes validate constraint incomes_owned_type_fk;
alter table public.expense_exceptions validate constraint expense_exceptions_owned_parent_fk;
alter table public.expense_overrides validate constraint expense_overrides_owned_parent_fk;
alter table public.income_exceptions validate constraint income_exceptions_owned_parent_fk;
alter table public.income_overrides validate constraint income_overrides_owned_parent_fk;

commit;
