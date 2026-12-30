-- Turns cross role back on for Member slots: a member can ask for another department's slot
-- with a reason, and an admin approves it in /admin > People. Leadboard is unchanged.
-- Run once in Supabase > SQL Editor. Safe to run again.
-- (Running upgrade-dept-only.sql afterwards would turn cross role off again.)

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
