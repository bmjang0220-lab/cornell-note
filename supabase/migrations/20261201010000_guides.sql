-- Daily guides: a teacher's message and a starting draft for one class, day and subject.
-- sent_at is empty while the teacher is still writing; students only see guides that were sent.

create table public.guides (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  day date not null,
  subject text not null check (char_length(btrim(subject)) between 1 and 30),
  unit text not null default '' check (char_length(unit) <= 60),
  message text not null default '' check (char_length(message) <= 2000),
  level text not null default 'first' check (level in ('first', 'practice', 'self')),
  rows jsonb not null default '[]' check (
    case when jsonb_typeof(rows) = 'array' then jsonb_array_length(rows) <= 20 and char_length(rows::text) <= 20000 else false end),
  summary text not null default '' check (char_length(summary) <= 1000),
  sent_at timestamptz,
  updated_at timestamptz not null default now()
);
create index on public.guides (class_id, day);

create function private.touch_guide() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger touch before update on public.guides for each row execute function private.touch_guide();

create function private.approved_in(p_class uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_members m
    where m.class_id = p_class and m.student_id = auth.uid() and m.approved_at is not null)
$$;
revoke all on function private.touch_guide(), private.approved_in(uuid) from public;
grant execute on function private.approved_in(uuid) to authenticated;

alter table public.guides enable row level security;
create policy "owner reads guides" on public.guides for select to authenticated using (private.owns_class(class_id));
create policy "approved students read sent guides" on public.guides for select to authenticated
  using (sent_at is not null and private.approved_in(class_id));
create policy "owner adds guides" on public.guides for insert to authenticated with check (private.owns_class(class_id));
create policy "owner edits guides" on public.guides for update to authenticated
  using (private.owns_class(class_id)) with check (private.owns_class(class_id));
create policy "owner deletes guides" on public.guides for delete to authenticated using (private.owns_class(class_id));

revoke all on public.guides from anon, authenticated;
grant select, delete on public.guides to authenticated;
grant insert (class_id, day, subject, unit, message, level, rows, summary, sent_at) on public.guides to authenticated;
grant update (day, subject, unit, message, level, rows, summary, sent_at) on public.guides to authenticated;
