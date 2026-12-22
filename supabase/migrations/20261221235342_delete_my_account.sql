-- Account deletion from inside the app (Apple requires it, guideline 5.1.1(v)).
--
-- Removes the caller's login. Every table's user_id is "on delete cascade", so
-- visits, patients, doctors, points, settings and error reports go with it in
-- one step: either all of it is deleted or none of it is.
--
-- It takes no arguments on purpose: the only account it can delete is the one
-- that is signed in and calling it.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.delete_my_account() from public, anon, authenticated;
grant execute on function public.delete_my_account() to authenticated;
