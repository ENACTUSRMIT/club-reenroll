-- =====================================================================
-- Club re-enrollment platform - database schema
-- Paste this WHOLE file into Supabase > SQL Editor > New query > Run.
-- Safe to read: member data is locked (RLS); members only talk to the
-- database through the functions at the bottom, admins through login.
-- =====================================================================

-- ---------- tables ----------
create table if not exists settings (
  id int primary key default 1 check (id = 1),
  club_name text not null default 'My Club',
  welcome_text text not null default ''
);
insert into settings (id) values (1) on conflict do nothing;

create table if not exists departments (
  id bigint generated always as identity primary key,
  name text not null unique,
  sort int not null default 0
);

create table if not exists semesters (
  id bigint generated always as identity primary key,
  name text not null unique,
  opens_at timestamptz,
  closes_at timestamptz,
  min_events int not null default 3,
  is_current boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists one_current_semester on semesters (is_current) where is_current;

create table if not exists events (
  id bigint generated always as identity primary key,
  semester_id bigint not null references semesters(id) on delete cascade,
  name text not null,
  description text not null default '',
  image_url text not null default '',
  is_mandatory boolean not null default false,
  lead_positions text[] not null default '{}',
  sort int not null default 0
);

-- one row per (event, department that may take a Member slot).
-- capacity NULL = unlimited. No row = that department cannot join.
create table if not exists event_slots (
  event_id bigint not null references events(id) on delete cascade,
  department_id bigint not null references departments(id) on delete cascade,
  capacity int check (capacity is null or capacity >= 0),
  primary key (event_id, department_id)
);

create table if not exists enrollments (
  id bigint generated always as identity primary key,
  semester_id bigint not null references semesters(id) on delete cascade,
  sid text not null,
  full_name text not null,
  email text not null,
  department_id bigint not null references departments(id),
  semester_no int,
  status text not null check (status in ('active', 'inactive', 'last_day')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (semester_id, sid)
);

create table if not exists registrations (
  id bigint generated always as identity primary key,
  semester_id bigint not null references semesters(id) on delete cascade,
  sid text not null,
  event_id bigint not null references events(id) on delete cascade,
  slot_department_id bigint not null references departments(id),
  is_cross boolean not null default false,
  cross_reason text,
  status text not null check (status in ('confirmed', 'pending_cross', 'waitlist')),
  created_at timestamptz not null default now(),
  unique (event_id, sid)
);
create index if not exists registrations_slot_idx on registrations (event_id, slot_department_id, status);

create table if not exists lead_applications (
  id bigint generated always as identity primary key,
  semester_id bigint not null references semesters(id) on delete cascade,
  sid text not null,
  event_id bigint not null references events(id) on delete cascade,
  position text not null,
  status text not null default 'applied' check (status in ('applied', 'selected', 'rejected')),
  created_at timestamptz not null default now(),
  unique (event_id, sid, position)
);

create table if not exists reduction_requests (
  id bigint generated always as identity primary key,
  semester_id bigint not null references semesters(id) on delete cascade,
  sid text not null,
  requested_min int not null check (requested_min >= 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  unique (semester_id, sid)
);

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  semester_id bigint,
  sid text,
  action text not null,
  detail text
);

create table if not exists admins (
  email text primary key,
  title text not null default ''
);

-- ---------- helpers ----------
create or replace function norm_sid(s text) returns text
language sql immutable as $$
  select upper(regexp_replace(coalesce(s, ''), '\s', '', 'g'))
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$$;

create or replace function log_action(p_sem bigint, p_sid text, p_action text, p_detail text default null)
returns void language sql security definer set search_path = public as $$
  insert into audit_log (semester_id, sid, action, detail) values (p_sem, p_sid, p_action, p_detail)
$$;

create or replace function assert_open(p_sem bigint) returns void
language plpgsql stable security definer set search_path = public as $$
declare s semesters%rowtype;
begin
  select * into s from semesters where id = p_sem;
  if not found then raise exception 'Semester not found'; end if;
  if s.opens_at is null or now() < s.opens_at then
    raise exception 'Registration has not opened yet';
  end if;
  if s.closes_at is not null and now() > s.closes_at then
    raise exception 'Registration is closed. Please contact the Executive Board';
  end if;
end $$;

-- Fill free seats of one (event, department) from its waitlist, first come first served.
create or replace function promote_waitlist(p_event bigint, p_dept bigint) returns void
language plpgsql security definer set search_path = public as $$
declare cap int; taken int; w registrations%rowtype;
begin
  select capacity into cap from event_slots
    where event_id = p_event and department_id = p_dept for update;
  if not found then return; end if;
  loop
    select count(*) into taken from registrations
      where event_id = p_event and slot_department_id = p_dept
        and status in ('confirmed', 'pending_cross');
    exit when cap is not null and taken >= cap;
    select * into w from registrations
      where event_id = p_event and slot_department_id = p_dept and status = 'waitlist'
      order by id limit 1;
    exit when not found;
    update registrations
      set status = case when w.is_cross then 'pending_cross' else 'confirmed' end
      where id = w.id;
    perform log_action(w.semester_id, w.sid, 'waitlist_promoted', 'event ' || p_event);
  end loop;
end $$;

create or replace function slots_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform promote_waitlist(new.event_id, new.department_id);
  return new;
end $$;
drop trigger if exists event_slots_promote on event_slots;
create trigger event_slots_promote after insert or update of capacity on event_slots
  for each row execute function slots_changed();

-- ---------- what a member sees ----------
create or replace function get_member_state(p_sem bigint, p_sid text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid); res jsonb;
begin
  select jsonb_build_object(
    'enrollment', (select to_jsonb(e) - 'id' from enrollments e where e.semester_id = p_sem and e.sid = v_sid),
    'registrations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'event_id', r.event_id, 'slot_department_id', r.slot_department_id,
        'is_cross', r.is_cross, 'cross_reason', r.cross_reason, 'status', r.status,
        'wait_pos', case when r.status = 'waitlist' then (
          select count(*) + 1 from registrations o
          where o.event_id = r.event_id and o.slot_department_id = r.slot_department_id
            and o.status = 'waitlist' and o.id < r.id) end
      ) order by r.id)
      from registrations r where r.semester_id = p_sem and r.sid = v_sid), '[]'::jsonb),
    'leads', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'event_id', l.event_id, 'position', l.position, 'status', l.status) order by l.id)
      from lead_applications l where l.semester_id = p_sem and l.sid = v_sid), '[]'::jsonb),
    'reduction', (select to_jsonb(q) - 'id' from reduction_requests q where q.semester_id = p_sem and q.sid = v_sid),
    'counted', (
      select count(distinct ev) from (
        select event_id as ev from registrations
          where semester_id = p_sem and sid = v_sid and status in ('confirmed', 'pending_cross')
        union
        select event_id from lead_applications
          where semester_id = p_sem and sid = v_sid and status = 'selected'
      ) x)
  ) into res;
  return res;
end $$;

-- slot numbers for every event of a semester (no personal data)
create or replace function get_availability(p_sem bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'event_id', s.event_id, 'department_id', s.department_id, 'capacity', s.capacity,
    'taken', (select count(*) from registrations r
              where r.event_id = s.event_id and r.slot_department_id = s.department_id
                and r.status in ('confirmed', 'pending_cross')),
    'waiting', (select count(*) from registrations r
              where r.event_id = s.event_id and r.slot_department_id = s.department_id
                and r.status = 'waitlist')
  )), '[]'::jsonb)
  from event_slots s join events e on e.id = s.event_id
  where e.semester_id = p_sem
$$;

-- ---------- member actions ----------
create or replace function save_enrollment(
  p_sem bigint, p_sid text, p_name text, p_email text, p_dept bigint, p_no int, p_status text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid); r record;
begin
  perform assert_open(p_sem);
  if v_sid = '' or length(trim(coalesce(p_name, ''))) = 0 or length(trim(coalesce(p_email, ''))) = 0 then
    raise exception 'Please fill in your SID, name and email';
  end if;
  if p_status not in ('active', 'inactive', 'last_day') then raise exception 'Invalid status'; end if;
  if not exists (select 1 from departments where id = p_dept) then raise exception 'Please choose a department'; end if;

  insert into enrollments (semester_id, sid, full_name, email, department_id, semester_no, status)
  values (p_sem, v_sid, trim(p_name), lower(trim(p_email)), p_dept, p_no, p_status)
  on conflict (semester_id, sid) do update
    set full_name = excluded.full_name, email = excluded.email, department_id = excluded.department_id,
        semester_no = excluded.semester_no, status = excluded.status, updated_at = now();
  perform log_action(p_sem, v_sid, 'enrollment_saved', p_status);

  if p_status <> 'active' then
    for r in delete from registrations where semester_id = p_sem and sid = v_sid
             returning event_id, slot_department_id loop
      perform promote_waitlist(r.event_id, r.slot_department_id);
    end loop;
    delete from lead_applications where semester_id = p_sem and sid = v_sid;
  else
    -- department changed: own (non-cross) registrations would no longer match
    for r in delete from registrations
             where semester_id = p_sem and sid = v_sid and is_cross = false and slot_department_id <> p_dept
             returning event_id, slot_department_id loop
      perform promote_waitlist(r.event_id, r.slot_department_id);
    end loop;
  end if;
  return get_member_state(p_sem, v_sid);
end $$;

create or replace function register_event(
  p_sem bigint, p_sid text, p_event bigint, p_dept bigint, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sid text := norm_sid(p_sid); en enrollments%rowtype; cap int; taken int;
  v_cross boolean; v_status text;
begin
  perform assert_open(p_sem);
  select * into en from enrollments where semester_id = p_sem and sid = v_sid;
  if not found then raise exception 'Please save your information first'; end if;
  if en.status <> 'active' then raise exception 'Set your status to Active before registering for events'; end if;
  if not exists (select 1 from events where id = p_event and semester_id = p_sem) then
    raise exception 'Event not found';
  end if;

  -- lock this slot row: two people clicking the last seat are handled one after the other
  select capacity into cap from event_slots where event_id = p_event and department_id = p_dept for update;
  if not found then raise exception 'This event has no slot for that department'; end if;
  if exists (select 1 from registrations where event_id = p_event and sid = v_sid) then
    raise exception 'You are already registered for this event';
  end if;

  v_cross := p_dept <> en.department_id;
  if v_cross and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Please give a reason for taking a role outside your department';
  end if;

  select count(*) into taken from registrations
    where event_id = p_event and slot_department_id = p_dept and status in ('confirmed', 'pending_cross');
  if cap is null or taken < cap then
    v_status := case when v_cross then 'pending_cross' else 'confirmed' end;
  else
    v_status := 'waitlist';
  end if;

  insert into registrations (semester_id, sid, event_id, slot_department_id, is_cross, cross_reason, status)
  values (p_sem, v_sid, p_event, p_dept, v_cross, nullif(trim(coalesce(p_reason, '')), ''), v_status);
  perform log_action(p_sem, v_sid, 'registered', 'event ' || p_event || ' -> ' || v_status);
  return get_member_state(p_sem, v_sid);
end $$;

create or replace function cancel_registration(p_sem bigint, p_sid text, p_event bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid); r record;
begin
  perform assert_open(p_sem);
  for r in delete from registrations where semester_id = p_sem and sid = v_sid and event_id = p_event
           returning slot_department_id loop
    perform promote_waitlist(p_event, r.slot_department_id);
  end loop;
  perform log_action(p_sem, v_sid, 'registration_cancelled', 'event ' || p_event);
  return get_member_state(p_sem, v_sid);
end $$;

create or replace function apply_lead(p_sem bigint, p_sid text, p_event bigint, p_position text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid); en enrollments%rowtype;
begin
  perform assert_open(p_sem);
  select * into en from enrollments where semester_id = p_sem and sid = v_sid;
  if not found then raise exception 'Please save your information first'; end if;
  if en.status <> 'active' then raise exception 'Set your status to Active before applying'; end if;
  if not exists (select 1 from events where id = p_event and semester_id = p_sem and p_position = any (lead_positions)) then
    raise exception 'That position does not exist for this event';
  end if;
  insert into lead_applications (semester_id, sid, event_id, position)
  values (p_sem, v_sid, p_event, p_position) on conflict do nothing;
  perform log_action(p_sem, v_sid, 'lead_applied', 'event ' || p_event || ' / ' || p_position);
  return get_member_state(p_sem, v_sid);
end $$;

create or replace function withdraw_lead(p_sem bigint, p_sid text, p_event bigint, p_position text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid);
begin
  perform assert_open(p_sem);
  delete from lead_applications
    where semester_id = p_sem and sid = v_sid and event_id = p_event and position = p_position and status = 'applied';
  perform log_action(p_sem, v_sid, 'lead_withdrawn', 'event ' || p_event || ' / ' || p_position);
  return get_member_state(p_sem, v_sid);
end $$;

create or replace function request_reduction(p_sem bigint, p_sid text, p_min int, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid);
begin
  perform assert_open(p_sem);
  if not exists (select 1 from enrollments where semester_id = p_sem and sid = v_sid) then
    raise exception 'Please save your information first';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Please give a reason'; end if;
  insert into reduction_requests (semester_id, sid, requested_min, reason)
  values (p_sem, v_sid, greatest(p_min, 0), trim(p_reason))
  on conflict (semester_id, sid) do update
    set requested_min = excluded.requested_min, reason = excluded.reason, status = 'pending', created_at = now();
  perform log_action(p_sem, v_sid, 'reduction_requested', p_min::text);
  return get_member_state(p_sem, v_sid);
end $$;

create or replace function cancel_reduction(p_sem bigint, p_sid text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid);
begin
  perform assert_open(p_sem);
  delete from reduction_requests where semester_id = p_sem and sid = v_sid and status = 'pending';
  return get_member_state(p_sem, v_sid);
end $$;

-- ---------- admin actions (each one checks you are an admin) ----------
create or replace function admin_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_admin', is_admin(),
    'can_claim', (auth.jwt() ->> 'email') is not null and not exists (select 1 from admins)
  )
$$;

-- the first person who signs in becomes admin while the admin list is empty
create or replace function claim_first_admin(p_title text default '') returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if (auth.jwt() ->> 'email') is null or exists (select 1 from admins) then return false; end if;
  insert into admins (email, title) values (lower(auth.jwt() ->> 'email'), coalesce(p_title, ''));
  return true;
end $$;

create or replace function admin_review_cross(p_reg bigint, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r registrations%rowtype;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  select * into r from registrations where id = p_reg;
  if not found then return; end if;
  if p_approve then
    update registrations set status = 'confirmed' where id = p_reg and status = 'pending_cross';
    perform log_action(r.semester_id, r.sid, 'cross_approved', 'event ' || r.event_id);
  else
    delete from registrations where id = p_reg;
    perform promote_waitlist(r.event_id, r.slot_department_id);
    perform log_action(r.semester_id, r.sid, 'cross_rejected', 'event ' || r.event_id);
  end if;
end $$;

create or replace function admin_remove_registration(p_reg bigint) returns void
language plpgsql security definer set search_path = public as $$
declare r registrations%rowtype;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  delete from registrations where id = p_reg returning * into r;
  if found then
    perform promote_waitlist(r.event_id, r.slot_department_id);
    perform log_action(r.semester_id, r.sid, 'admin_removed_registration', 'event ' || r.event_id);
  end if;
end $$;

-- selecting someone for a Leadboard position releases their Member slot in that event
create or replace function admin_set_lead(p_app bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare a lead_applications%rowtype; r record;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  if p_status not in ('applied', 'selected', 'rejected') then raise exception 'Invalid status'; end if;
  update lead_applications set status = p_status where id = p_app returning * into a;
  if not found then return; end if;
  if p_status = 'selected' then
    for r in delete from registrations where event_id = a.event_id and sid = a.sid
             returning slot_department_id loop
      perform promote_waitlist(a.event_id, r.slot_department_id);
    end loop;
  end if;
  perform log_action(a.semester_id, a.sid, 'lead_' || p_status, 'event ' || a.event_id || ' / ' || a.position);
end $$;

create or replace function admin_review_reduction(p_id bigint, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare q reduction_requests%rowtype;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update reduction_requests set status = case when p_approve then 'approved' else 'rejected' end
    where id = p_id returning * into q;
  if found then perform log_action(q.semester_id, q.sid, 'reduction_' || q.status, q.requested_min::text); end if;
end $$;

create or replace function admin_delete_enrollment(p_sem bigint, p_sid text) returns void
language plpgsql security definer set search_path = public as $$
declare v_sid text := norm_sid(p_sid); r record;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  for r in delete from registrations where semester_id = p_sem and sid = v_sid
           returning event_id, slot_department_id loop
    perform promote_waitlist(r.event_id, r.slot_department_id);
  end loop;
  delete from lead_applications where semester_id = p_sem and sid = v_sid;
  delete from reduction_requests where semester_id = p_sem and sid = v_sid;
  delete from enrollments where semester_id = p_sem and sid = v_sid;
  perform log_action(p_sem, v_sid, 'admin_deleted_enrollment');
end $$;

-- copy every event (and its slots) of one semester into another
create or replace function admin_copy_events(p_from bigint, p_to bigint) returns int
language plpgsql security definer set search_path = public as $$
declare e events%rowtype; new_id bigint; n int := 0;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  for e in select * from events where semester_id = p_from order by sort, id loop
    insert into events (semester_id, name, description, image_url, is_mandatory, lead_positions, sort)
    values (p_to, e.name, e.description, e.image_url, e.is_mandatory, e.lead_positions, e.sort)
    returning id into new_id;
    insert into event_slots (event_id, department_id, capacity)
      select new_id, department_id, capacity from event_slots where event_id = e.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- security: lock the tables ----------
alter table settings enable row level security;
alter table departments enable row level security;
alter table semesters enable row level security;
alter table events enable row level security;
alter table event_slots enable row level security;
alter table enrollments enable row level security;
alter table registrations enable row level security;
alter table lead_applications enable row level security;
alter table reduction_requests enable row level security;
alter table audit_log enable row level security;
alter table admins enable row level security;

do $$
declare t text;
begin
  -- everyone may read the public set-up (club name, departments, semesters, events, slots)
  foreach t in array array['settings', 'departments', 'semesters', 'events', 'event_slots'] loop
    execute format('drop policy if exists public_read on %I', t);
    execute format('create policy public_read on %I for select using (true)', t);
  end loop;
  -- admins may do everything on every table
  foreach t in array array['settings', 'departments', 'semesters', 'events', 'event_slots', 'enrollments',
                           'registrations', 'lead_applications', 'reduction_requests', 'audit_log', 'admins'] loop
    execute format('drop policy if exists admin_all on %I', t);
    execute format('create policy admin_all on %I for all using (is_admin()) with check (is_admin())', t);
  end loop;
end $$;

-- table privileges (RLS above still decides who can actually read or write rows)
grant usage on schema public to anon, authenticated;
grant select on settings, departments, semesters, events, event_slots to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- internal helpers must not be callable from the browser
revoke execute on function promote_waitlist(bigint, bigint) from public, anon, authenticated;
revoke execute on function log_action(bigint, text, text, text) from public, anon, authenticated;
revoke execute on function assert_open(bigint) from public, anon, authenticated;
revoke execute on function slots_changed() from public, anon, authenticated;

-- ---------- image upload (club logo + event pictures) ----------
-- Safe to run again.
alter table settings add column if not exists logo_url text not null default '';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-images', 'club-images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = 2097152, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "club images: admins upload" on storage.objects;
create policy "club images: admins upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'club-images' and public.is_admin());

drop policy if exists "club images: admins delete" on storage.objects;
create policy "club images: admins delete" on storage.objects
  for delete to authenticated using (bucket_id = 'club-images' and public.is_admin());
