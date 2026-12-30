'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, rpc } from '@/lib/supabase';
import { REG_LABEL, STATUS_LABEL, countdown, fmtDateTime, normSid, windowState } from '@/lib/helpers';

const emptyForm = { name: '', email: '', dept: '', no: '', status: 'active' };

export default function MemberPage() {
  const [boot, setBoot] = useState({ loading: true, error: '' });
  const [settings, setSettings] = useState({ club_name: 'Club', welcome_text: '' });
  const [depts, setDepts] = useState([]);
  const [sem, setSem] = useState(null);
  const [events, setEvents] = useState([]);
  const [avail, setAvail] = useState([]);
  const [sid, setSid] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [state, setState] = useState(null); // answer of get_member_state
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [now, setNow] = useState(Date.now());

  const say = (msg, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), err ? 6000 : 2800);
  };

  // ---------- loading ----------
  const loadConfig = useCallback(async () => {
    const [s, d, sems] = await Promise.all([
      supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('departments').select('*').order('sort').order('name'),
      supabase.from('semesters').select('*').eq('is_current', true).maybeSingle(),
    ]);
    if (s.error || d.error || sems.error) throw new Error((s.error || d.error || sems.error).message);
    if (s.data) setSettings(s.data);
    setDepts(d.data || []);
    setSem(sems.data);
    if (sems.data) {
      const ev = await supabase
        .from('events')
        .select('*, event_slots(*)')
        .eq('semester_id', sems.data.id)
        .order('sort')
        .order('id');
      if (ev.error) throw new Error(ev.error.message);
      setEvents(ev.data || []);
      setAvail((await rpc('get_availability', { p_sem: sems.data.id })) || []);
    }
    return sems.data;
  }, []);

  const loadMember = useCallback(async (semId, theSid, prefill = true) => {
    const s = normSid(theSid);
    if (!s) return null;
    const st = await rpc('get_member_state', { p_sem: semId, p_sid: s });
    setState(st);
    if (prefill && st.enrollment) {
      const e = st.enrollment;
      setForm({
        name: e.full_name, email: e.email, dept: String(e.department_id),
        no: e.semester_no ?? '', status: e.status,
      });
    }
    return st;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const semData = await loadConfig();
        const saved = typeof window !== 'undefined' ? localStorage.getItem('reenroll_sid') : '';
        if (saved && semData) {
          setSid(saved);
          await loadMember(semData.id, saved);
        }
        setBoot({ loading: false, error: '' });
      } catch (e) {
        setBoot({ loading: false, error: e.message });
      }
    })();
  }, [loadConfig, loadMember]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // refresh slot numbers every 10 seconds while the page is open
  const winState = windowState(sem, now);
  useEffect(() => {
    if (!sem) return;
    const t = setInterval(async () => {
      try {
        setAvail((await rpc('get_availability', { p_sem: sem.id })) || []);
        if (state?.enrollment) await loadMember(sem.id, sid, false);
      } catch { /* ignore */ }
    }, 10000);
    return () => clearInterval(t);
  }, [sem, sid, state?.enrollment, loadMember]);

  // ---------- actions ----------
  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      const result = await fn();
      if (result && typeof result === 'object' && 'registrations' in result) setState(result);
      if (sem) setAvail((await rpc('get_availability', { p_sem: sem.id })) || []);
      if (okMsg) say(okMsg);
    } catch (e) {
      say(e.message, true);
      if (sem) {
        try { setAvail((await rpc('get_availability', { p_sem: sem.id })) || []); } catch { /* ignore */ }
      }
    } finally {
      setBusy(false);
    }
  };

  const lookup = () =>
    run(async () => {
      const st = await loadMember(sem.id, sid);
      localStorage.setItem('reenroll_sid', normSid(sid));
      if (!st?.enrollment) say('No registration found yet. Please fill in your information below.');
      return null;
    });

  const saveInfo = () =>
    run(
      async () => {
        const res = await rpc('save_enrollment', {
          p_sem: sem.id, p_sid: sid, p_name: form.name, p_email: form.email,
          p_dept: Number(form.dept) || 0, p_no: form.no === '' ? null : Number(form.no), p_status: form.status,
        });
        localStorage.setItem('reenroll_sid', normSid(sid));
        return res;
      },
      'Information saved'
    );

  const registerEvent = (eventId, deptId, reason) =>
    run(() => rpc('register_event', { p_sem: sem.id, p_sid: sid, p_event: eventId, p_dept: deptId, p_reason: reason || null }), 'Done');
  const cancelEvent = (eventId) =>
    run(() => rpc('cancel_registration', { p_sem: sem.id, p_sid: sid, p_event: eventId }), 'Registration cancelled');
  const applyLead = (eventId, position) =>
    run(() => rpc('apply_lead', { p_sem: sem.id, p_sid: sid, p_event: eventId, p_position: position }), `Applied for ${position}`);
  const withdrawLead = (eventId, position) =>
    run(() => rpc('withdraw_lead', { p_sem: sem.id, p_sid: sid, p_event: eventId, p_position: position }), 'Application withdrawn');
  const askReduction = (n, reason) =>
    run(() => rpc('request_reduction', { p_sem: sem.id, p_sid: sid, p_min: n, p_reason: reason }), 'Request sent to the Executive Board');
  const cancelReduction = () =>
    run(() => rpc('cancel_reduction', { p_sem: sem.id, p_sid: sid }), 'Request withdrawn');

  // ---------- derived ----------
  const deptName = useMemo(() => Object.fromEntries(depts.map((d) => [d.id, d.name])), [depts]);
  const enrolled = state?.enrollment;
  const isActive = enrolled?.status === 'active';
  const canAct = winState === 'open' && !busy;
  const reduction = state?.reduction;
  const effectiveMin =
    reduction?.status === 'approved' ? reduction.requested_min : sem?.min_events ?? 3;
  const counted = state?.counted ?? 0;
  const missingMandatory = events.filter(
    (e) => e.is_mandatory && !state?.registrations?.some((r) => r.event_id === e.id && r.status !== 'waitlist')
  );

  if (boot.loading) return <div className="member"><div className="wrap loading" role="status">Loading…</div></div>;
  if (boot.error)
    return (
      <div className="wrap">
        <div className="notice error">
          Could not reach the database: {boot.error}. If the project was paused, ask an admin to restore it in Supabase.
        </div>
      </div>
    );

  return (
    <div className="member">
      <header className="hero">
        <div className="inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {settings.logo_url ? <img src={settings.logo_url} alt="" style={{ height: 52, maxWidth: 140, objectFit: 'contain', flex: '0 0 auto' }} /> : null}
            <h1>
              <span>{settings.club_name}</span> Member Re-enrollment &amp; Event Allocation
              {sem ? ` – ${sem.name}` : ''}
            </h1>
          </div>
          {settings.welcome_text ? <p>{settings.welcome_text}</p> : null}
        </div>
      </header>

      {sem && isActive && (
        <div className="status-bar">
          <div className="inner">
            <strong>
              {counted} / {effectiveMin} events
            </strong>
            <div className="progress" role="progressbar" aria-label="Events joined" aria-valuemin={0} aria-valuemax={effectiveMin} aria-valuenow={Math.min(counted, effectiveMin)}>
              <div style={{ width: `${Math.min(100, (counted / Math.max(effectiveMin, 1)) * 100)}%` }} />
            </div>
            {counted >= effectiveMin ? (
              <span className="badge green">Minimum reached</span>
            ) : (
              <span className="badge amber">Need {effectiveMin - counted} more</span>
            )}
          </div>
        </div>
      )}

      <main className="wrap">
        {!sem && <div className="notice warn">There is no open semester yet. Please come back later.</div>}

        {sem && (
          <div className={`notice ${winState === 'open' ? 'ok' : winState === 'before' ? 'info' : 'warn'}`}>
            {winState === 'before' && (
              <>Registration opens on <b>{fmtDateTime(sem.opens_at)}</b> (in {countdown(new Date(sem.opens_at).getTime() - now)}). You can look around, but registering starts then.</>
            )}
            {winState === 'open' && (
              <>Registration is <b>open</b>{sem.closes_at ? <> until <b>{fmtDateTime(sem.closes_at)}</b></> : null}. Slots are first come, first served.</>
            )}
            {winState === 'closed' && (
              <>Registration closed on {fmtDateTime(sem.closes_at)}. If you need a change, please contact the Executive Board.</>
            )}
          </div>
        )}

        {sem && (
          <div className="card">
            <h2>1. Personal information &amp; status</h2>
            <label htmlFor="sid">Your SID *</label>
            <div className="row">
              <input id="sid" type="text" autoCapitalize="none" autoCorrect="off" value={sid} placeholder="e.g. s3987654" onChange={(e) => setSid(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && lookup()} />
              <div style={{ flex: '0 0 auto' }}>
                <button className="ghost" onClick={lookup} disabled={busy || !sid.trim()}>Find my registration</button>
              </div>
            </div>
            <div className="hint">Already registered? Enter your SID and press the button to see or change your choices.</div>

            <label htmlFor="name">Full name *</label>
            <input id="name" type="text" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <label htmlFor="email">RMIT mail *</label>
            <input id="email" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <div className="row">
              <div>
                <label htmlFor="dept">Department *</label>
                <select id="dept" value={form.dept} onChange={(e) => setForm({ ...form, dept: e.target.value })}>
                  <option value="">Choose…</option>
                  {depts.filter((d) => !(d.covers || []).length).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="semno">This is my … semester in the club <span className="hint">(number, trial semester counts)</span></label>
                <input id="semno" type="number" inputMode="numeric" min="1" value={form.no} onChange={(e) => setForm({ ...form, no: e.target.value })} />
              </div>
            </div>
            <fieldset>
              <legend>Will you be back on board with us? *</legend>
              {Object.entries(STATUS_LABEL).map(([v, l]) => (
                <label key={v} className="radio">
                  <input type="radio" name="status" checked={form.status === v} onChange={() => setForm({ ...form, status: v })} />
                  <span>{l}</span>
                </label>
              ))}
            </fieldset>
            {form.status !== 'active' && (
              <div className="notice warn" style={{ marginTop: 8 }}>
                If you choose Inactive or Last day, any event you registered for will be released. You can switch back to Active any time while registration is open.
              </div>
            )}
            <div className="actions">
              <button onClick={saveInfo} disabled={!canAct || !sid.trim()}>
                {enrolled ? 'Update my information' : 'Save & continue'}
              </button>
              {enrolled && <span className="badge blue">Saved: {STATUS_LABEL[enrolled.status]}</span>}
            </div>
          </div>
        )}

        {sem && enrolled && !isActive && (
          <div className="notice info">
            You are marked as <b>{STATUS_LABEL[enrolled.status]}</b>, so there is nothing more to do. Changed your mind? Switch to Active above.
          </div>
        )}

        {sem && isActive && (
          <>
            <div className="card">
              <h2>2. Choose your events</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Each active member joins at least <b>{sem.min_events}</b> events. An event is only open to the departments listed on its card.
                Register as a <b>Member</b> in the slot of your department, and/or <b>apply for a Leadboard position</b> – the Executive Board picks
                the leaders afterwards. Being selected for a Leadboard position releases your Member slot in that event.
              </p>
              {missingMandatory.length > 0 && (
                <div className="notice warn">
                  Required event{missingMandatory.length > 1 ? 's' : ''} you have not joined yet: <b>{missingMandatory.map((e) => e.name).join(', ')}</b>
                </div>
              )}
            </div>
            <div className="events">
              {events.map((ev) => (
                <EventCard
                  key={ev.id}
                  ev={ev}
                  avail={avail.filter((a) => a.event_id === ev.id)}
                  state={state}
                  myDept={enrolled.department_id}
                  depts={depts}
                  deptName={deptName}
                  canAct={canAct}
                  onRegister={registerEvent}
                  onCancel={cancelEvent}
                  onApply={applyLead}
                  onWithdraw={withdrawLead}
                />
              ))}
              {events.length === 0 && <div className="notice info">No events have been published for this semester yet.</div>}
            </div>

            {(counted < effectiveMin || reduction) && (
              <div className="card" style={{ marginTop: 16 }}>
                <h2>3. Need fewer events?</h2>
                <ReductionBox
                  reduction={reduction}
                  counted={counted}
                  min={sem.min_events}
                  canAct={canAct}
                  onSend={askReduction}
                  onCancel={cancelReduction}
                />
              </div>
            )}

            {isActive && counted >= effectiveMin && (
              <div className="notice ok" style={{ marginTop: 16, fontSize: 16 }}>
                {counted > effectiveMin ? (
                  <>
                    <b>Wow, {counted} events! 🙌</b>
                    <div style={{ marginTop: 4, whiteSpace: 'pre-line' }}>
                      {settings.over_text || `You registered ${counted - effectiveMin} more than the minimum. Thank you for going the extra mile for the club, we really appreciate your energy!`}
                    </div>
                  </>
                ) : (
                  <>
                    <b>You are all set, {String(enrolled.full_name || '').split(' ').slice(-1)[0] || 'thank you'}! 🎉</b>
                    <div style={{ marginTop: 4, whiteSpace: 'pre-line' }}>
                      {settings.done_text || `Thank you for re-enrolling. You are registered for ${counted} event${counted === 1 ? '' : 's'} this semester. Leaders create leaders, and we are glad to have you on board. See you at the events!`}
                    </div>
                  </>
                )}
                {winState === 'open' && <div className="muted small" style={{ marginTop: 6 }}>You can still change your choices until registration closes.</div>}
              </div>
            )}
            {isActive && counted < effectiveMin && reduction?.status === 'pending' && counted >= reduction.requested_min && (
              <div className="notice info" style={{ marginTop: 16 }}>
                <b>Thank you!</b> You are registered for {counted} event{counted === 1 ? '' : 's'}, and your request to join only {reduction.requested_min} is waiting for the Executive Board. We will get back to you soon.
              </div>
            )}
          </>
        )}

        <p className="muted small" style={{ textAlign: 'center' }}>
          Enrollment is first come, first served and selections are not guaranteed. If you need support after registering, contact your manager.
        </p>
      </main>
      {toast && <div className={`toast ${toast.err ? 'err' : ''}`} role={toast.err ? 'alert' : 'status'}>{toast.msg}</div>}
    </div>
  );
}

function EventCard({ ev, avail, state, myDept, depts, deptName, canAct, onRegister, onCancel, onApply, onWithdraw }) {
  const slots = [...(ev.event_slots || [])]
    .map((s) => {
      const a = avail.find((x) => x.department_id === s.department_id) || { taken: 0, waiting: 0 };
      return { ...s, taken: Number(a.taken), waiting: Number(a.waiting) };
    })
    .sort((a, b) => (deptName[a.department_id] || '').localeCompare(deptName[b.department_id] || ''));

  const reg = state?.registrations?.find((r) => r.event_id === ev.id);
  const leads = (state?.leads || []).filter((l) => l.event_id === ev.id);
  // a combined group (e.g. Program = Operation + HR) counts as "own" for the departments it covers
  const isOwn = (id) => id === myDept || (depts.find((d) => d.id === id)?.covers || []).includes(myDept);
  const ownSlot = slots.find((x) => isOwn(x.department_id));
  const ownSlots = slots.filter((x) => isOwn(x.department_id));
  const allowed = ownSlots.length > 0; // events are only open to the departments that have a slot
  const [role, setRole] = useState('');
  const chosen = Number(role) || ownSlot?.department_id;
  const chosenSlot = slots.find((s) => s.department_id === chosen);
  const full = chosenSlot && chosenSlot.capacity !== null && chosenSlot.taken >= chosenSlot.capacity;

  const cls = reg?.status === 'confirmed' ? 'green' : 'blue';

  return (
    <div className="event">
      {ev.image_url && <div className="pic" style={{ backgroundImage: `url(${ev.image_url})` }} />}
      <div className="body">
        <div className="title">
          <h3 style={{ margin: 0 }}>{ev.name}</h3>
          {ev.is_mandatory && <span className="badge red">Required</span>}
        </div>
        {ev.description && <div className="desc">{ev.description}</div>}

        <div>
          <p className="sub">Member slots</p>
          <div className="slots">
            {slots.length === 0 && <span className="muted small">No member slots</span>}
            {slots.map((s) => {
              const isFull = s.capacity !== null && s.taken >= s.capacity;
              return (
                <span key={s.department_id} className={`slot ${isFull ? 'full' : ''}`}>
                  {deptName[s.department_id]}: {s.capacity === null ? `${s.taken} joined` : `${s.taken}/${s.capacity}`}
                  {isFull ? ' · Full' : ''}
                  {isFull && s.waiting > 0 ? ` (+${s.waiting} waiting)` : ''}
                </span>
              );
            })}
          </div>
        </div>

        <div className="sep" />
        {reg ? (
          <div>
            <span className={`badge ${cls}`}>
              {REG_LABEL[reg.status]}
              {reg.status === 'waitlist' ? ` #${reg.wait_pos}` : ''}
            </span>{' '}
            <span className="small muted">
              as Member ({deptName[reg.slot_department_id]})
            </span>
            <div className="actions">
              <button className="danger small" disabled={!canAct} onClick={() => onCancel(ev.id)}>
                {reg.status === 'waitlist' ? 'Leave waitlist' : 'Cancel registration'}
              </button>
            </div>
          </div>
        ) : allowed ? (
          <div>
            {ownSlots.length > 1 && (
              <>
                <label htmlFor={`role-${ev.id}`} style={{ marginTop: 0 }}>Join as Member of</label>
                <select id={`role-${ev.id}`} value={String(chosen || '')} onChange={(e) => setRole(e.target.value)}>
                  {ownSlots.map((s) => (
                    <option key={s.department_id} value={s.department_id}>{deptName[s.department_id]}</option>
                  ))}
                </select>
              </>
            )}
            <div className="actions">
              <button disabled={!canAct || !chosen} onClick={() => onRegister(ev.id, chosen, '')}>
                {full ? 'Join waitlist' : 'Register as Member'}
              </button>
            </div>
          </div>
        ) : (
          <div className="muted small">This event is not open for your department.</div>
        )}

        {allowed && (ev.lead_positions || []).length > 0 && (
          <>
            <div className="sep" />
            <div>
              <p className="sub">Leadboard (same departments as the slots above)</p>
              <div className="pill-list">
                {ev.lead_positions.map((p) => {
                  const l = leads.find((x) => x.position === p);
                  if (!l)
                    return (
                      <button key={p} className="ghost small" disabled={!canAct} onClick={() => onApply(ev.id, p)}>
                        Apply: {p}
                      </button>
                    );
                  if (l.status === 'applied')
                    return (
                      <button key={p} className="gold small" disabled={!canAct} onClick={() => onWithdraw(ev.id, p)} title="Click to withdraw">
                        ✓ Applied: {p} (withdraw)
                      </button>
                    );
                  return (
                    <span key={p} className={`badge ${l.status === 'selected' ? 'green' : 'red'}`}>
                      {l.status === 'selected' ? 'Selected' : 'Not selected'}: {p}
                    </span>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ReductionBox({ reduction, counted, min, canAct, onSend, onCancel }) {
  const [n, setN] = useState(Math.max(min - 1, 0));
  const [reason, setReason] = useState('');
  if (reduction) {
    return (
      <div>
        <span className={`badge ${reduction.status === 'approved' ? 'green' : reduction.status === 'rejected' ? 'red' : 'amber'}`}>
          {reduction.status === 'pending' ? 'Waiting for review' : reduction.status === 'approved' ? 'Approved' : 'Rejected'}
        </span>{' '}
        You asked for <b>{reduction.requested_min}</b> events: “{reduction.reason}”
        {reduction.status === 'pending' && (
          <div className="actions">
            <button className="danger small" disabled={!canAct} onClick={onCancel}>Withdraw request</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div>
      <p className="muted" style={{ marginTop: 0 }}>
        If personal circumstances mean you cannot join {min} events, ask the Executive Board to lower your minimum. They review requests by hand.
      </p>
      <div className="row">
        <div>
          <label htmlFor="reduce-n">Events I can join</label>
          <input id="reduce-n" inputMode="numeric" type="number" min="0" max={min} value={n} onChange={(e) => setN(Number(e.target.value))} />
        </div>
        <div style={{ flex: '3 1 300px' }}>
          <label htmlFor="reduce-why">Reason</label>
          <input id="reduce-why" type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      <div className="actions">
        <button className="ghost" disabled={!canAct || !reason.trim()} onClick={() => onSend(n, reason)}>Send request</button>
        {counted >= min && <span className="muted small">You already reached the minimum.</span>}
      </div>
    </div>
  );
}
