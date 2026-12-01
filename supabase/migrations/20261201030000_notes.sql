-- Student notes on the server, and teacher comments on them.
-- A student writes only through save_note, and only while approved in a class. Readers are the student and,
-- for notes changed after the approval, the teacher of that class. Classmates never see each other's notes.

create sequence public.note_seq;

create table public.notes (
  owner_id uuid not null references auth.users (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 60),
  day date,
  subject text not null default '',
  guide_id uuid,
  data jsonb not null,
  version integer not null default 1,
  deleted boolean not null default false,
  seq bigint not null default nextval('public.note_seq'),
  changed_at timestamptz not null default now(),
  primary key (owner_id, id)
);
create index on public.notes (owner_id, seq);
create index on public.notes (day, owner_id);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  note_id text not null,
  teacher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  foreign key (owner_id, note_id) references public.notes (owner_id, id) on delete cascade
);
create index on public.comments (owner_id, note_id);
create index on public.comments (teacher_id);

-- ---- helpers ----
create function private.approved_student() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_members m where m.student_id = auth.uid() and m.approved_at is not null)
$$;

create function private.teaches(p_student uuid, p_changed timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_teacher() and exists (
    select 1 from public.class_members m join public.classes c on c.id = m.class_id
    where m.student_id = p_student and c.teacher_id = auth.uid() and m.approved_at is not null and m.approved_at <= p_changed)
$$;

create function private.can_comment(p_owner uuid, p_note text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.notes n where n.owner_id = p_owner and n.id = p_note and not n.deleted
    and private.teaches(n.owner_id, n.changed_at))
$$;

create function private.fresh_comment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.body is distinct from old.body then new.seen_at := null; end if; -- an edited comment is new again
  return new;
end $$;
create trigger fresh before update on public.comments for each row execute function private.fresh_comment();

revoke all on function private.approved_student(), private.teaches(uuid, timestamptz), private.can_comment(uuid, text), private.fresh_comment() from public;
grant execute on function private.teaches(uuid, timestamptz), private.can_comment(uuid, text) to authenticated;

-- ---- row level security ----
alter table public.notes enable row level security;
alter table public.comments enable row level security;

create policy "read own notes" on public.notes for select to authenticated using (owner_id = (select auth.uid()));
create policy "teacher reads class notes" on public.notes for select to authenticated
  using (not deleted and private.teaches(owner_id, changed_at));

create policy "student reads own comments" on public.comments for select to authenticated using (owner_id = (select auth.uid()));
create policy "teacher reads class comments" on public.comments for select to authenticated using (teacher_id = (select auth.uid()) and private.can_comment(owner_id, note_id));
create policy "teacher comments" on public.comments for insert to authenticated
  with check (teacher_id = (select auth.uid()) and private.can_comment(owner_id, note_id));
create policy "teacher edits comment" on public.comments for update to authenticated
  using (teacher_id = (select auth.uid()) and private.can_comment(owner_id, note_id)) with check (teacher_id = (select auth.uid()));
create policy "teacher deletes comment" on public.comments for delete to authenticated
  using (teacher_id = (select auth.uid()) and private.can_comment(owner_id, note_id));

revoke all on public.notes, public.comments from anon, authenticated;
revoke all on sequence public.note_seq from anon, authenticated;
grant select on public.notes to authenticated;
grant select, delete on public.comments to authenticated;
grant insert (owner_id, note_id, body) on public.comments to authenticated;
grant update (body) on public.comments to authenticated;

-- ---- calls used by the app ----
-- p_base is the version the device last saw. When the server has moved on, nothing is written and the server's copy comes back,
-- so the device can keep both.
create function public.save_note(p_id text, p_base integer, p_data jsonb, p_deleted boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_row public.notes;
  v_data jsonb := case when p_deleted then '{}'::jsonb else p_data end;
  v_day date;
  v_guide uuid;
  v_subject text;
begin
  if v_me is null or not private.approved_student() then raise exception 'not_allowed'; end if;
  if v_data is null or jsonb_typeof(v_data) <> 'object' then raise exception 'bad_note'; end if;
  if char_length(v_data::text) > 3000000 then raise exception 'too_big'; end if;
  if v_data ->> 'date' ~ '^\d{4}-\d{2}-\d{2}$' then
    begin v_day := (v_data ->> 'date')::date; exception when others then v_day := null; end;
  end if;
  if v_data ->> 'guide' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then v_guide := (v_data ->> 'guide')::uuid; end if;
  v_subject := left(coalesce(v_data ->> 'subject', ''), 60);

  perform pg_advisory_xact_lock(hashtextextended(v_me::text, 0)); -- one save at a time per student keeps seq in order
  select * into v_row from public.notes n where n.owner_id = v_me and n.id = p_id;
  if not found then
    if (select count(*) from public.notes n where n.owner_id = v_me) >= 5000 then raise exception 'too_many'; end if;
    insert into public.notes (owner_id, id, day, subject, guide_id, data, deleted)
    values (v_me, p_id, v_day, v_subject, v_guide, v_data, p_deleted) returning * into v_row;
    return jsonb_build_object('version', v_row.version);
  end if;
  if v_row.version <> p_base then
    return jsonb_build_object('conflict', true, 'version', v_row.version, 'deleted', v_row.deleted, 'data', v_row.data);
  end if;
  update public.notes n set day = v_day, subject = v_subject, guide_id = v_guide, data = v_data, deleted = p_deleted,
    version = n.version + 1, seq = nextval('public.note_seq'), changed_at = now()
  where n.owner_id = v_me and n.id = p_id returning * into v_row;
  if p_deleted then delete from public.comments c where c.owner_id = v_me and c.note_id = p_id; end if;
  return jsonb_build_object('version', v_row.version);
end $$;

create function public.seen_comments(p_note text) returns void
language sql security definer set search_path = '' as $$
  update public.comments set seen_at = now() where owner_id = auth.uid() and note_id = p_note and seen_at is null
$$;

revoke execute on function public.save_note(text, integer, jsonb, boolean), public.seen_comments(text) from public, anon;
grant execute on function public.save_note(text, integer, jsonb, boolean), public.seen_comments(text) to authenticated;
