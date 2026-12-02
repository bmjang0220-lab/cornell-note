-- A teacher deletes the accounts of students in one of their classes, with everything stored for them
-- (class places, notes, comments). A student who is also in another teacher's class is only taken out of this class,
-- so one teacher cannot erase work another teacher is responsible for. Teachers' accounts are never deleted here.

create function public.delete_students(p_class uuid, p_students uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member record;
  v_deleted integer := 0;
  v_kept integer := 0;
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  for v_member in
    select m.student_id from public.class_members m
    where m.class_id = p_class and (p_students is null or m.student_id = any (p_students))
    for update
  loop
    if exists (select 1 from auth.users u join public.approved_teachers t on t.email = lower(u.email) where u.id = v_member.student_id)
       or exists (select 1 from public.class_members o join public.classes c on c.id = o.class_id
                  where o.student_id = v_member.student_id and c.teacher_id <> auth.uid()) then
      delete from public.class_members m where m.class_id = p_class and m.student_id = v_member.student_id;
      v_kept := v_kept + 1;
    else
      delete from auth.users u where u.id = v_member.student_id; -- removes class places, notes and comments with it
      v_deleted := v_deleted + 1;
    end if;
  end loop;
  return jsonb_build_object('deleted', v_deleted, 'kept', v_kept);
end $$;

revoke execute on function public.delete_students(uuid, uuid[]) from public, anon;
grant execute on function public.delete_students(uuid, uuid[]) to authenticated;
