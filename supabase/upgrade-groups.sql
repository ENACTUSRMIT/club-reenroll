-- Upgrade: combined departments (e.g. Program = Operation + HR) and the "all done" message.
-- Run once in Supabase > SQL Editor. Safe to run again.
alter table settings add column if not exists done_text text not null default '';
alter table departments add column if not exists covers bigint[] not null default '{}';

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
  if exists (select 1 from departments where id = p_dept and cardinality(covers) > 0) then
    raise exception 'Please choose your own department, not a combined group';
  end if;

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
               and not exists (select 1 from departments g where g.id = slot_department_id and p_dept = any (g.covers))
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
  v_cross boolean; v_status text; v_covers bigint[];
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

  -- a combined group (e.g. Program = Operation + HR) counts as "own department" for the departments it covers
  select covers into v_covers from departments where id = p_dept;
  v_cross := p_dept <> en.department_id and not (en.department_id = any (coalesce(v_covers, '{}')));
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
