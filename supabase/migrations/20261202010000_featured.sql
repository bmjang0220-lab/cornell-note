-- Praised notes: a teacher shows a copy of a good note to the rest of the class.
-- Classmates only ever see the copy taken when it was posted, never the student's own note, and never the student's
-- account id. The name is shown only when the teacher chose to. The student or the teacher can take it down at any time.

create table public.featured (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  note_id text not null,
  teacher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  praise text not null default '' check (char_length(praise) <= 500),
  display_name text, -- filled only when the teacher chose to show the name
  data jsonb not null,
  created_at timestamptz not null default now(),
  unique (class_id, owner_id, note_id)
);
create index on public.featured (class_id);
create index on public.featured (owner_id);

-- Everything goes through the calls below; nobody reads or writes the table directly.
alter table public.featured enable row level security;
revoke all on public.featured from anon, authenticated;

create function public.feature_note(p_class uuid, p_owner uuid, p_note text, p_praise text, p_show_name boolean, p_with_ink boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_note public.notes;
  v_name text;
  v_id uuid;
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  select m.display_name into v_name from public.class_members m
  where m.class_id = p_class and m.student_id = p_owner and m.approved_at is not null;
  if not found then raise exception 'not_allowed'; end if;
  select * into v_note from public.notes n where n.owner_id = p_owner and n.id = p_note and not n.deleted;
  if not found or not private.teaches(p_owner, v_note.changed_at) then raise exception 'not_allowed'; end if;
  insert into public.featured (class_id, owner_id, note_id, praise, display_name, data)
  values (p_class, p_owner, p_note, left(btrim(coalesce(p_praise, '')), 500), case when p_show_name then v_name end,
    jsonb_build_object('subject', v_note.data -> 'subject', 'unit', v_note.data -> 'unit', 'date', v_note.data -> 'date',
      'rows', coalesce(v_note.data -> 'rows', '[]'), 'summary', v_note.data -> 'summary', 'inkText', v_note.data -> 'inkText',
      'ink', case when p_with_ink then coalesce(v_note.data -> 'ink', '[]') else '[]' end, 'inkHeight', v_note.data -> 'inkHeight'))
  on conflict (class_id, owner_id, note_id) do update
    set praise = excluded.praise, display_name = excluded.display_name, data = excluded.data, created_at = now(), teacher_id = auth.uid()
  returning id into v_id;
  return v_id;
end $$;

-- What the caller may see: approved classmates and the class teacher. "mine" marks the caller's own notes;
-- owner and note ids are given only to the teacher, and the note id to the note's owner.
create function public.featured_list() returns table (id uuid, class_id uuid, praise text, display_name text, data jsonb,
  created_at timestamptz, mine boolean, owner_id uuid, note_id text)
language sql stable security definer set search_path = '' as $$
  select f.id, f.class_id, f.praise, f.display_name, f.data, f.created_at, f.owner_id = auth.uid(),
    case when private.owns_class(f.class_id) then f.owner_id end,
    case when private.owns_class(f.class_id) or f.owner_id = auth.uid() then f.note_id end
  from public.featured f
  where private.owns_class(f.class_id) or private.approved_in(f.class_id)
  order by f.created_at desc
  limit 300
$$;

create function public.unfeature(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.featured f where f.id = p_id and (f.owner_id = auth.uid() or private.owns_class(f.class_id));
  if not found then raise exception 'not_allowed'; end if;
end $$;

-- A note the student deletes stops being shown; so do a class's posts when its year is finished.
create function private.drop_featured() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted then delete from public.featured f where f.owner_id = new.owner_id and f.note_id = new.id; end if;
  return new;
end $$;
create trigger drop_featured after update of deleted on public.notes for each row execute function private.drop_featured();

create or replace function public.finish_class(p_class uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  delete from public.class_members where class_id = p_class;
  delete from public.class_email_invites where class_id = p_class;
  delete from public.class_invites where class_id = p_class;
  delete from public.featured where class_id = p_class;
end $$;

revoke all on function private.drop_featured() from public;
revoke execute on function public.feature_note(uuid, uuid, text, text, boolean, boolean), public.featured_list(), public.unfeature(uuid) from public, anon;
grant execute on function public.feature_note(uuid, uuid, text, text, boolean, boolean), public.featured_list(), public.unfeature(uuid) to authenticated;
