-- Only the teacher takes a student out of a class. finish_class ends a school year in one step.
drop policy "leave or remove" on public.class_members;
create policy "owner removes members" on public.class_members for delete to authenticated
  using (private.owns_class(class_id));

create function public.finish_class(p_class uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  delete from public.class_members where class_id = p_class;
  delete from public.class_email_invites where class_id = p_class;
  delete from public.class_invites where class_id = p_class;
end $$;
revoke execute on function public.finish_class(uuid) from public, anon;
grant execute on function public.finish_class(uuid) to authenticated;
