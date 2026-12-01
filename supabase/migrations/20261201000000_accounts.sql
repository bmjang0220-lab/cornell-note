-- Accounts, classes and invitations.
-- A teacher is a Google account whose address is in approved_teachers. This is checked on every request,
-- so removing an address takes effect at once. Do not put real addresses in this file: it goes to GitHub.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.approved_teachers (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%')
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
create index on public.classes (teacher_id);

create table public.class_invites (
  class_id uuid primary key references public.classes (id) on delete cascade,
  code text not null unique,
  expires_at timestamptz not null
);

create table public.class_email_invites (
  class_id uuid not null references public.classes (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%' and char_length(email) <= 254),
  primary key (class_id, email)
);
create index on public.class_email_invites (email);

-- approved_at is set by the teacher after checking the guardian's consent form.
create table public.class_members (
  class_id uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 20),
  joined_at timestamptz not null default now(),
  approved_at timestamptz,
  primary key (class_id, student_id)
);
create index on public.class_members (student_id);

-- ---- helpers ----
-- Only an address confirmed through Google counts, so a password sign-up with someone else's address gains nothing.
create function private.my_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google'
      and lower(i.identity_data ->> 'email') = lower(u.email))
$$;

create function private.is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.approved_teachers t where t.email = private.my_email())
$$;

create function private.owns_class(p_class uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_teacher() and exists (select 1 from public.classes c where c.id = p_class and c.teacher_id = auth.uid())
$$;

create function private.in_class(p_class uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_members m where m.class_id = p_class and m.student_id = auth.uid())
$$;

create function private.add_member(p_class uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.my_email() is null then raise exception 'google_required'; end if;
  if private.is_teacher() then raise exception 'teacher_cannot_join'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 20 then raise exception 'bad_name'; end if;
  insert into public.class_members (class_id, student_id, display_name)
  values (p_class, auth.uid(), btrim(p_name)) on conflict do nothing;
end $$;

revoke all on all functions in schema private from public;
grant execute on function private.is_teacher(), private.owns_class(uuid), private.in_class(uuid) to authenticated;

-- ---- row level security ----
alter table public.approved_teachers enable row level security; -- no policies: nobody reads this through the API
alter table public.classes enable row level security;
alter table public.class_invites enable row level security;
alter table public.class_email_invites enable row level security;
alter table public.class_members enable row level security;

create policy "read own or joined classes" on public.classes for select to authenticated
  using (teacher_id = (select auth.uid()) or private.in_class(id));
create policy "owner renames" on public.classes for update to authenticated
  using (private.owns_class(id)) with check (teacher_id = (select auth.uid()));
create policy "owner reads invite" on public.class_invites for select to authenticated
  using (private.owns_class(class_id));
create policy "owner reads email invites" on public.class_email_invites for select to authenticated
  using (private.owns_class(class_id));
create policy "owner adds email invites" on public.class_email_invites for insert to authenticated
  with check (private.owns_class(class_id));
create policy "owner removes email invites" on public.class_email_invites for delete to authenticated
  using (private.owns_class(class_id));
create policy "read members" on public.class_members for select to authenticated
  using (student_id = (select auth.uid()) or private.owns_class(class_id));
create policy "leave or remove" on public.class_members for delete to authenticated
  using (student_id = (select auth.uid()) or private.owns_class(class_id));

revoke all on public.approved_teachers, public.classes, public.class_invites, public.class_email_invites, public.class_members from anon, authenticated;
grant select on public.classes, public.class_invites to authenticated;
grant update (name) on public.classes to authenticated;
grant select, insert, delete on public.class_email_invites to authenticated;
grant select, delete on public.class_members to authenticated;

-- ---- calls used by the app ----
create function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select case when private.is_teacher() then 'teacher' else 'student' end
$$;

create function public.new_invite(p_class uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  insert into public.class_invites (class_id, code, expires_at)
  values (p_class, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)), now() + interval '7 days')
  on conflict (class_id) do update set code = excluded.code, expires_at = excluded.expires_at;
end $$;

create function public.stop_invite(p_class uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  delete from public.class_invites where class_id = p_class;
end $$;

create function public.create_class(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.is_teacher() then raise exception 'not_allowed'; end if;
  insert into public.classes (teacher_id, name) values (auth.uid(), btrim(p_name)) returning id into v_id;
  perform public.new_invite(v_id);
  return v_id;
end $$;

create function public.peek_invite(p_code text) returns text
language sql stable security definer set search_path = '' as $$
  select c.name from public.class_invites i join public.classes c on c.id = i.class_id
  where i.code = upper(btrim(p_code)) and i.expires_at > now()
$$;

create function public.join_by_code(p_code text, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_class uuid;
begin
  select i.class_id into v_class from public.class_invites i where i.code = upper(btrim(p_code)) and i.expires_at > now();
  if v_class is null then raise exception 'bad_invite'; end if;
  perform private.add_member(v_class, p_name);
end $$;

create function public.my_email_invites() returns table (class_id uuid, class_name text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name from public.class_email_invites e join public.classes c on c.id = e.class_id
  where e.email = private.my_email() and not private.in_class(c.id)
$$;

create function public.join_by_email(p_class uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.class_email_invites e where e.class_id = p_class and e.email = private.my_email()) then
    raise exception 'bad_invite';
  end if;
  perform private.add_member(p_class, p_name);
  delete from public.class_email_invites e where e.class_id = p_class and e.email = private.my_email();
end $$;

create function public.approve_member(p_class uuid, p_student uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.owns_class(p_class) then raise exception 'not_allowed'; end if;
  update public.class_members set approved_at = now() where class_id = p_class and student_id = p_student and approved_at is null;
end $$;

do $$
declare f text;
begin
  foreach f in array array['my_role()', 'new_invite(uuid)', 'stop_invite(uuid)', 'create_class(text)', 'peek_invite(text)',
    'join_by_code(text,text)', 'my_email_invites()', 'join_by_email(uuid,text)', 'approve_member(uuid,uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
