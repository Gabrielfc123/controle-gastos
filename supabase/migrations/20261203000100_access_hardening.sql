begin;

revoke all on table public.profiles, public.categories, public.income_types, public.incomes, public.expenses,
  public.expense_exceptions, public.expense_overrides, public.income_exceptions, public.income_overrides
  from public, anon;

-- Profiles are populated by the signup trigger. Users may read their own profile.
revoke all on table public.profiles from authenticated;
grant select on table public.profiles to authenticated;
drop policy if exists profiles_insert on public.profiles;
alter policy profiles_select on public.profiles to authenticated using ((select auth.uid()) = id);

alter policy categories_all on public.categories to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy income_types_all on public.income_types to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy incomes_all on public.incomes to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy expenses_all on public.expenses to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy expense_exceptions_all on public.expense_exceptions to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy expense_overrides_all on public.expense_overrides to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy income_exceptions_all on public.income_exceptions to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy income_overrides_all on public.income_overrides to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter function public.handle_new_user() set search_path = '';
revoke execute on function public.handle_new_user() from public, anon, authenticated;
do $$
begin
  if pg_catalog.to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;

commit;
