-- Upgrade: events are only for the departments that have a slot (no cross role, Leadboard included),
-- plus a separate thank-you message for members who register more than the minimum.
-- Run once in Supabase > SQL Editor. Safe to run again.
alter table settings add column if not exists over_text text not null default '';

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
  if v_cross then
    raise exception 'This event is not open for your department';  -- members only join slots of their own department
  end if;

  select count(*) into taken from registrations
    where event_id = p_event and slot_department_id = p_dept and status in ('confirmed', 'pending_cross');
  if cap is null or taken < cap then
    v_status := 'confirmed';
  else
    v_status := 'waitlist';
  end if;

  insert into registrations (semester_id, sid, event_id, slot_department_id, is_cross, cross_reason, status)
  values (p_sem, v_sid, p_event, p_dept, false, null, v_status);
  perform log_action(p_sem, v_sid, 'registered', 'event ' || p_event || ' -> ' || v_status);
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
  -- Leadboard follows the same rule as Member slots: only departments that have a slot in the event
  if not exists (
    select 1 from event_slots es join departments d on d.id = es.department_id
    where es.event_id = p_event and (es.department_id = en.department_id or en.department_id = any (d.covers))
  ) then
    raise exception 'This event is not open for your department';
  end if;
  insert into lead_applications (semester_id, sid, event_id, position)
  values (p_sem, v_sid, p_event, p_position) on conflict do nothing;
  perform log_action(p_sem, v_sid, 'lead_applied', 'event ' || p_event || ' / ' || p_position);
  return get_member_state(p_sem, v_sid);
end $$;
