'use client';

import { useMemo, useState } from 'react';
import { STATUS_LABEL } from '@/lib/helpers';
import { LEAD_LABEL, roleMap, roleParts } from '@/lib/roles';
import { useSemData, useLookups } from '@/components/AdminPeople';

// One page that shows everything: who joined which event and in which role.
export default function OverviewTab({ sem, depts, say }) {
  const data = useSemData(sem, say);
  const { person, dept } = useLookups(data, depts);
  const [q, setQ] = useState('');
  const [deptF, setDeptF] = useState('');
  const [only, setOnly] = useState('');
  const [view, setView] = useState('events');

  const roles = useMemo(() => roleMap(data.regs, data.leads), [data.regs, data.leads]);
  const stats = useMemo(() => {
    const counted = {};
    data.regs.forEach((r) => { if (r.status !== 'waitlist') (counted[r.sid] ||= new Set()).add(r.event_id); });
    data.leads.forEach((l) => { if (l.status === 'selected') (counted[l.sid] ||= new Set()).add(l.event_id); });
    return { counted, red: Object.fromEntries(data.reductions.map((r) => [r.sid, r])) };
  }, [data.regs, data.leads, data.reductions]);
  const minFor = (sid) => (stats.red[sid]?.status === 'approved' ? stats.red[sid].requested_min : sem.min_events);
  const countFor = (sid) => stats.counted[sid]?.size || 0;

  if (data.loading) return <div className="muted">Loading…</div>;

  const active = data.enrollments.filter((e) => e.status === 'active');
  const met = active.filter((e) => countFor(e.sid) >= minFor(e.sid)).length;
  const nameOf = (sid) => person[sid]?.full_name || sid;
  const text = q.trim().toLowerCase();
  const people = data.enrollments.filter((e) => {
    if (text && ![e.full_name, e.sid, e.email].some((v) => (v || '').toLowerCase().includes(text))) return false;
    if (deptF && String(e.department_id) !== deptF) return false;
    if (only === 'below') return e.status === 'active' && countFor(e.sid) < minFor(e.sid);
    if (only === 'none') return e.status === 'active' && countFor(e.sid) === 0;
    if (only === 'met') return e.status === 'active' && countFor(e.sid) >= minFor(e.sid);
    return true;
  });

  const Names = ({ items }) => (
    <>
      {items.map((it, i) => (
        <span key={it.key} title={it.title} style={{ marginRight: 10, display: 'inline-block' }}>
          {it.label}{it.note ? <span className="muted small"> {it.note}</span> : null}{i < items.length - 1 ? '' : ''}
        </span>
      ))}
    </>
  );

  return (
    <>
      <div className="card">
        <div className="row" style={{ flexWrap: 'wrap', gap: 18 }}>
          <div><b>{data.enrollments.length}</b><div className="muted small">members registered</div></div>
          <div><b>{active.length}</b><div className="muted small">active</div></div>
          <div><b>{met}</b><div className="muted small">met their minimum</div></div>
          <div><b>{active.length - met}</b><div className="muted small">still below the minimum</div></div>
          <div><b>{data.regs.filter((r) => r.status === 'confirmed').length}</b><div className="muted small">Member seats taken</div></div>
          <div><b>{data.regs.filter((r) => r.status === 'waitlist').length}</b><div className="muted small">on waitlists</div></div>
          <div><b>{data.leads.length}</b><div className="muted small">Leadboard applications</div></div>
        </div>
      </div>

      <div className="toolbar">
        <div className="tabs" style={{ margin: 0 }}>
          <button className={view === 'events' ? 'on' : ''} onClick={() => setView('events')}>By event</button>
          <button className={view === 'members' ? 'on' : ''} onClick={() => setView('members')}>By member</button>
        </div>
        {view === 'members' && (
          <>
            <div><label>Search</label><input type="text" placeholder="name, SID or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div>
              <label>Department</label>
              <select value={deptF} onChange={(e) => setDeptF(e.target.value)}>
                <option value="">All</option>
                {depts.filter((d) => !(d.covers || []).length).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
            <div>
              <label>Show</label>
              <select value={only} onChange={(e) => setOnly(e.target.value)}>
                <option value="">Everyone</option>
                <option value="below">Active, below minimum</option>
                <option value="none">Active, no event yet</option>
                <option value="met">Active, minimum met</option>
              </select>
            </div>
          </>
        )}
      </div>

      {view === 'events' && (
        <>
          {data.events.length === 0 && <div className="notice info">No events in this semester yet.</div>}
          {data.events.map((ev) => {
            const regs = data.regs.filter((r) => r.event_id === ev.id);
            const leads = data.leads.filter((l) => l.event_id === ev.id);
            const slots = [...(ev.event_slots || [])].sort((a, b) => (dept[a.department_id] || '').localeCompare(dept[b.department_id] || ''));
            const waiting = regs.filter((r) => r.status === 'waitlist').length;
            return (
              <details className="card" key={ev.id} open>
                <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 17 }}>
                  {ev.name}
                  {ev.is_mandatory && <span className="badge red" style={{ marginLeft: 8 }}>Required</span>}
                  <span className="muted small" style={{ fontWeight: 400, marginLeft: 10 }}>
                    {regs.length - waiting} Member{regs.length - waiting === 1 ? '' : 's'}
                    {waiting > 0 ? ` · ${waiting} waitlist` : ''}
                    {(ev.lead_positions || []).length > 0 ? ` · ${leads.length} Leadboard application${leads.length === 1 ? '' : 's'}` : ''}
                  </span>
                </summary>

                <p className="sub">Member slots</p>
                {slots.length === 0 ? <span className="muted small">No department has a slot yet.</span> : (
                  <table>
                    <thead><tr><th>Department</th><th>Seats</th><th>Members</th><th>Waitlist</th></tr></thead>
                    <tbody>
                      {slots.map((s) => {
                        const mine = regs.filter((r) => r.slot_department_id === s.department_id);
                        const conf = mine.filter((r) => r.status !== 'waitlist');
                        const wait = mine.filter((r) => r.status === 'waitlist');
                        const full = s.capacity !== null && conf.length >= s.capacity;
                        return (
                          <tr key={s.department_id}>
                            <td>{dept[s.department_id]}</td>
                            <td><span className={`badge ${full ? 'amber' : 'green'}`}>{conf.length}/{s.capacity === null ? '∞' : s.capacity}</span></td>
                            <td>{conf.length === 0 ? <span className="muted small">–</span> : <Names items={conf.map((r) => ({ key: r.id, label: nameOf(r.sid), title: r.sid, note: leads.some((l) => l.sid === r.sid) ? '(also applied Leadboard)' : '' }))} />}</td>
                            <td>{wait.length === 0 ? <span className="muted small">–</span> : <Names items={wait.map((r, i) => ({ key: r.id, label: nameOf(r.sid), title: r.sid, note: `#${i + 1}` }))} />}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                {(ev.lead_positions || []).length > 0 && (
                  <>
                    <p className="sub" style={{ marginTop: 14 }}>Leadboard</p>
                    <table>
                      <thead><tr><th>Position</th><th>Applicants</th></tr></thead>
                      <tbody>
                        {ev.lead_positions.map((pos) => {
                          const apps = leads.filter((l) => l.position === pos);
                          return (
                            <tr key={pos}>
                              <td>{pos}<div className="muted small">{apps.length} applicant{apps.length === 1 ? '' : 's'}</div></td>
                              <td>
                                {apps.length === 0 ? <span className="muted small">–</span> : apps.map((a) => (
                                  <span key={a.id} style={{ marginRight: 12, display: 'inline-block', marginBottom: 4 }}>
                                    {nameOf(a.sid)} <span className="muted small">({dept[person[a.sid]?.department_id] || ''})</span>{' '}
                                    <span className={`badge ${a.status === 'selected' ? 'green' : a.status === 'rejected' ? 'red' : 'amber'}`}>{LEAD_LABEL[a.status]}</span>
                                  </span>
                                ))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </>
                )}
              </details>
            );
          })}
        </>
      )}

      {view === 'members' && (
        <div className="card flat">
          <div className="table-scroll" style={{ maxHeight: 640 }}>
            <table>
              <thead>
                <tr>
                  <th style={{ left: 0, zIndex: 3 }}>Member</th>
                  <th>Joined</th>
                  {data.events.map((ev) => <th key={ev.id} style={{ minWidth: 130 }}>{ev.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {people.map((e) => {
                  const c = countFor(e.sid), m = minFor(e.sid);
                  return (
                    <tr key={e.id}>
                      <td style={{ position: 'sticky', left: 0, background: '#fff', zIndex: 1, minWidth: 190 }}>
                        {e.full_name}
                        <div className="muted small">{e.sid} · {dept[e.department_id]}</div>
                      </td>
                      <td>
                        {e.status === 'active' ? <span className={`badge ${c >= m ? 'green' : 'amber'}`}>{c}/{m}</span> : <span className="badge red">{STATUS_LABEL[e.status]}</span>}
                      </td>
                      {data.events.map((ev) => (
                        <td key={ev.id}>
                          {roleParts(roles.get(`${e.sid}|${ev.id}`), dept).map((p, i) => (
                            <div key={i} style={{ marginBottom: 3 }}><span className={`badge ${p.tone}`}>{p.kind === 'lead' ? `Lead: ${p.short}` : p.short}</span></div>
                          ))}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                {people.length === 0 && <tr><td colSpan={2 + data.events.length} className="muted">Nobody matches.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ margin: '8px 4px 0' }}>
            Green “Member” = confirmed seat, blue = waitlist, “Lead: …” = Leadboard application (amber = applied, green = selected, red = not selected).
          </p>
        </div>
      )}
    </>
  );
}
