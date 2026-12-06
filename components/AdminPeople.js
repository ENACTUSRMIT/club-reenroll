'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, rpc, must } from '@/lib/supabase';
import { REG_LABEL, STATUS_LABEL, fmtDateTime } from '@/lib/helpers';
import { exportSemester } from '@/lib/export';

// Loads everything about one semester and keeps it fresh.
export function useSemData(sem, say) {
  const [d, setD] = useState({ enrollments: [], regs: [], leads: [], reductions: [], events: [] });
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    try {
      const [enrollments, regs, leads, reductions, events] = await Promise.all([
        must(supabase.from('enrollments').select('*').eq('semester_id', sem.id).order('full_name')),
        must(supabase.from('registrations').select('*').eq('semester_id', sem.id).order('id')),
        must(supabase.from('lead_applications').select('*').eq('semester_id', sem.id).order('id')),
        must(supabase.from('reduction_requests').select('*').eq('semester_id', sem.id).order('id')),
        must(supabase.from('events').select('*, event_slots(*)').eq('semester_id', sem.id).order('sort').order('id')),
      ]);
      setD({ enrollments, regs, leads, reductions, events });
    } catch (e) { say(e.message, true); }
    setLoading(false);
  }, [sem.id, say]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  return { ...d, loading, load };
}

export function useLookups(data, depts) {
  return useMemo(() => {
    const person = Object.fromEntries(data.enrollments.map((e) => [e.sid, e]));
    const dept = Object.fromEntries(depts.map((x) => [x.id, x.name]));
    const event = Object.fromEntries(data.events.map((x) => [x.id, x.name]));
    return { person, dept, event };
  }, [data.enrollments, data.events, depts]);
}

export function PeopleTab({ sem, depts, say }) {
  const data = useSemData(sem, say);
  const { person, dept, event } = useLookups(data, depts);
  const [view, setView] = useState('members');
  const [q, setQ] = useState('');
  const [ev, setEv] = useState('');
  const [only, setOnly] = useState('');
  const [busy, setBusy] = useState(false);

  const stats = useMemo(() => {
    const counted = {};
    data.regs.forEach((r) => { if (r.status !== 'waitlist') (counted[r.sid] ||= new Set()).add(r.event_id); });
    data.leads.forEach((l) => { if (l.status === 'selected') (counted[l.sid] ||= new Set()).add(l.event_id); });
    const red = Object.fromEntries(data.reductions.map((r) => [r.sid, r]));
    return { counted, red };
  }, [data.regs, data.leads, data.reductions]);

  const minFor = (sid) => (stats.red[sid]?.status === 'approved' ? stats.red[sid].requested_min : sem.min_events);
  const countFor = (sid) => stats.counted[sid]?.size || 0;

  const pending = data.regs.filter((r) => r.status === 'pending_cross');
  const text = q.trim().toLowerCase();
  const matches = (e) => !text || [e.full_name, e.sid, e.email].some((v) => (v || '').toLowerCase().includes(text));

  const call = async (fn, msg) => {
    setBusy(true);
    try { await fn(); say(msg); await data.load(); } catch (e) { say(e.message, true); }
    setBusy(false);
  };

  const members = data.enrollments.filter(matches).filter((e) => {
    if (only === 'below') return e.status === 'active' && countFor(e.sid) < minFor(e.sid);
    if (only) return e.status === only;
    return true;
  });
  const regs = data.regs.filter((r) => (!ev || String(r.event_id) === ev) && (!person[r.sid] || matches(person[r.sid])));

  const doExport = async () => {
    try {
      await exportSemester({ sem, depts, ...data, counted: stats.counted, minFor });
    } catch (e) { say('Export failed: ' + e.message, true); }
  };

  const total = data.enrollments.length;
  const active = data.enrollments.filter((e) => e.status === 'active').length;

  return (
    <>
      <div className="card">
        <div className="row" style={{ alignItems: 'center' }}>
          <div><b>{total}</b> members registered · <b>{active}</b> active · <b>{total - active}</b> inactive / last day</div>
          <div style={{ flex: '0 0 auto' }}>
            <button className="gold" onClick={doExport}>Export to Excel</button>
          </div>
        </div>
      </div>

      {pending.length > 0 && (
        <div className="card">
          <h2>Cross-role requests waiting for approval ({pending.length})</h2>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Member</th><th>Own dept</th><th>Event</th><th>Wants slot of</th><th>Reason</th><th /></tr></thead>
              <tbody>
                {pending.map((r) => (
                  <tr key={r.id}>
                    <td>{person[r.sid]?.full_name} <span className="muted small">{r.sid}</span></td>
                    <td>{dept[person[r.sid]?.department_id]}</td>
                    <td>{event[r.event_id]}</td>
                    <td>{dept[r.slot_department_id]}</td>
                    <td>{r.cross_reason}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="small" disabled={busy} onClick={() => call(() => rpc('admin_review_cross', { p_reg: r.id, p_approve: true }), 'Approved')}>Approve</button>{' '}
                      <button className="danger small" disabled={busy} onClick={() => call(() => rpc('admin_review_cross', { p_reg: r.id, p_approve: false }), 'Rejected, slot released')}>Reject</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="toolbar">
        <div className="tabs" style={{ margin: 0 }}>
          <button className={view === 'members' ? 'on' : ''} onClick={() => setView('members')}>Members</button>
          <button className={view === 'regs' ? 'on' : ''} onClick={() => setView('regs')}>Registrations</button>
        </div>
        <div><label>Search</label><input type="text" placeholder="name, SID or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {view === 'regs' ? (
          <div>
            <label>Event</label>
            <select value={ev} onChange={(e) => setEv(e.target.value)}>
              <option value="">All events</option>
              {data.events.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        ) : (
          <div>
            <label>Show</label>
            <select value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="">Everyone</option>
              <option value="below">Active, below minimum</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="last_day">Last day</option>
            </select>
          </div>
        )}
      </div>

      <div className="card flat">
        <div className="table-scroll">
          {view === 'members' ? (
            <table>
              <thead><tr><th>Name</th><th>SID</th><th>Department</th><th>Sem #</th><th>Status</th><th>Events</th><th>Registered</th><th /></tr></thead>
              <tbody>
                {members.map((e) => {
                  const c = countFor(e.sid), m = minFor(e.sid);
                  return (
                    <tr key={e.id}>
                      <td>{e.full_name}<div className="muted small">{e.email}</div></td>
                      <td>{e.sid}</td>
                      <td>{dept[e.department_id]}</td>
                      <td>{e.semester_no ?? ''}</td>
                      <td><span className={`badge ${e.status === 'active' ? 'green' : 'red'}`}>{STATUS_LABEL[e.status]}</span></td>
                      <td>
                        {e.status === 'active' ? <span className={`badge ${c >= m ? 'green' : 'amber'}`}>{c}/{m}</span> : '–'}
                        {stats.red[e.sid] && <div className="muted small">Reduction: {stats.red[e.sid].status}</div>}
                      </td>
                      <td className="muted small">{fmtDateTime(e.updated_at)}</td>
                      <td>
                        <button className="danger small" disabled={busy} onClick={() => window.confirm(`Delete ${e.full_name}'s enrollment and all their choices?`) && call(() => rpc('admin_delete_enrollment', { p_sem: sem.id, p_sid: e.sid }), 'Deleted')}>Delete</button>
                      </td>
                    </tr>
                  );
                })}
                {members.length === 0 && <tr><td colSpan="8" className="muted">Nobody yet.</td></tr>}
              </tbody>
            </table>
          ) : (
            <table>
              <thead><tr><th>Event</th><th>Member</th><th>Member's dept</th><th>Slot of</th><th>Status</th><th>Reason</th><th /></tr></thead>
              <tbody>
                {regs.map((r) => (
                  <tr key={r.id}>
                    <td>{event[r.event_id]}</td>
                    <td>{person[r.sid]?.full_name} <span className="muted small">{r.sid}</span></td>
                    <td>{dept[person[r.sid]?.department_id]}</td>
                    <td>{dept[r.slot_department_id]}</td>
                    <td><span className={`badge ${r.status === 'confirmed' ? 'green' : r.status === 'waitlist' ? 'blue' : 'amber'}`}>{REG_LABEL[r.status]}</span></td>
                    <td>{r.cross_reason}</td>
                    <td><button className="danger small" disabled={busy} onClick={() => window.confirm('Remove this registration?') && call(() => rpc('admin_remove_registration', { p_reg: r.id }), 'Removed')}>Remove</button></td>
                  </tr>
                ))}
                {regs.length === 0 && <tr><td colSpan="7" className="muted">No registrations.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

export function LeadTab({ sem, depts, say }) {
  const data = useSemData(sem, say);
  const { person, dept } = useLookups(data, depts);
  const [busy, setBusy] = useState(false);

  const set = async (id, status) => {
    setBusy(true);
    try { await rpc('admin_set_lead', { p_app: id, p_status: status }); await data.load(); }
    catch (e) { say(e.message, true); }
    setBusy(false);
  };

  const evs = data.events.filter((e) => (e.lead_positions || []).length > 0);
  if (data.loading) return <div className="muted">Loading…</div>;
  return (
    <>
      <div className="notice info">
        Selecting someone releases their Member slot in that event (the next person on the waitlist moves up) and counts the event toward their minimum.
      </div>
      {evs.length === 0 && <div className="notice info">No event has Leadboard positions.</div>}
      {evs.map((ev) => (
        <div className="card" key={ev.id}>
          <h2>{ev.name}</h2>
          {ev.lead_positions.map((p) => {
            const apps = data.leads.filter((l) => l.event_id === ev.id && l.position === p);
            return (
              <div key={p} style={{ marginBottom: 12 }}>
                <p className="sub">{p} · {apps.length} applicant{apps.length === 1 ? '' : 's'}</p>
                {apps.length === 0 ? <span className="muted small">No applicants yet.</span> : (
                  <table>
                    <thead><tr><th>Applicant</th><th>Dept</th><th>Status</th><th>Other applications</th><th /></tr></thead>
                    <tbody>
                      {apps.map((a) => {
                        const others = data.leads.filter((l) => l.sid === a.sid && l.id !== a.id && l.status === 'selected').length;
                        return (
                          <tr key={a.id}>
                            <td>{person[a.sid]?.full_name} <span className="muted small">{a.sid}</span></td>
                            <td>{dept[person[a.sid]?.department_id]}</td>
                            <td><span className={`badge ${a.status === 'selected' ? 'green' : a.status === 'rejected' ? 'red' : 'blue'}`}>{a.status}</span></td>
                            <td className="muted small">{others > 0 ? `Already selected for ${others} other position(s)` : ''}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              <button className="small" disabled={busy || a.status === 'selected'} onClick={() => set(a.id, 'selected')}>Select</button>{' '}
                              <button className="danger small" disabled={busy || a.status === 'rejected'} onClick={() => set(a.id, 'rejected')}>Reject</button>{' '}
                              {a.status !== 'applied' && <button className="ghost small" disabled={busy} onClick={() => set(a.id, 'applied')}>Reset</button>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

export function RequestsTab({ sem, depts, say }) {
  const data = useSemData(sem, say);
  const { person, dept } = useLookups(data, depts);
  const [busy, setBusy] = useState(false);
  const review = async (id, ok) => {
    setBusy(true);
    try { await rpc('admin_review_reduction', { p_id: id, p_approve: ok }); await data.load(); }
    catch (e) { say(e.message, true); }
    setBusy(false);
  };
  return (
    <div className="card flat">
      <div style={{ padding: 18, paddingBottom: 6 }}>
        <h2>Requests to reduce the minimum number of events</h2>
        <p className="muted small" style={{ marginTop: 0 }}>Approved requests lower that member's minimum in the member page and in the Excel export.</p>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Member</th><th>Dept</th><th>Asks for</th><th>Reason</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data.reductions.map((r) => (
              <tr key={r.id}>
                <td>{person[r.sid]?.full_name} <span className="muted small">{r.sid}</span></td>
                <td>{dept[person[r.sid]?.department_id]}</td>
                <td>{r.requested_min} (instead of {sem.min_events})</td>
                <td>{r.reason}</td>
                <td><span className={`badge ${r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}`}>{r.status}</span></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="small" disabled={busy || r.status === 'approved'} onClick={() => review(r.id, true)}>Approve</button>{' '}
                  <button className="danger small" disabled={busy || r.status === 'rejected'} onClick={() => review(r.id, false)}>Reject</button>
                </td>
              </tr>
            ))}
            {data.reductions.length === 0 && <tr><td colSpan="6" className="muted">No requests.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ActivityTab({ sem, say }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    must(supabase.from('audit_log').select('*').eq('semester_id', sem.id).order('id', { ascending: false }).limit(300))
      .then(setRows).catch((e) => say(e.message, true));
  }, [sem.id, say]);
  return (
    <div className="card flat">
      <div style={{ padding: 18, paddingBottom: 6 }}>
        <h2>Activity log</h2>
        <p className="muted small" style={{ marginTop: 0 }}>The latest 300 actions. Useful when someone claims their registration was changed by someone else.</p>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>When</th><th>SID</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td>{fmtDateTime(r.at)}</td><td>{r.sid}</td><td>{r.action}</td><td className="muted small">{r.detail}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
