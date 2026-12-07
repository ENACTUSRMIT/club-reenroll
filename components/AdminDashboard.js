'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase, must } from '@/lib/supabase';
import { fmtDateTime, windowState } from '@/lib/helpers';
import { useSemData, useLookups } from '@/components/AdminPeople';

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

function Kpi({ value, label, sub, tone }) {
  return (
    <div className="kpi">
      <div className={`kpi-value ${tone || ''}`}>{value}</div>
      <div className="kpi-label">{label}</div>
      {sub ? <div className="muted small">{sub}</div> : null}
    </div>
  );
}

function Bar({ value, max, tone }) {
  const w = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return <div className="bar"><div className={`bar-fill ${tone || ''}`} style={{ width: `${w}%` }} /></div>;
}

// Bars of how many people registered per hour (or per day when the window is long).
function Timeline({ times }) {
  if (times.length === 0) return <div className="muted small">No registrations yet.</div>;
  const sorted = [...times].sort((a, b) => a - b);
  const span = sorted[sorted.length - 1] - sorted[0];
  const hourly = span <= 72 * 3600 * 1000;
  const step = hourly ? 3600 * 1000 : 86400 * 1000;
  const floor = (t) => {
    const d = new Date(t);
    if (hourly) d.setMinutes(0, 0, 0); else d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const start = floor(sorted[0]);
  const n = Math.min(Math.floor((floor(sorted[sorted.length - 1]) - start) / step) + 1, 96);
  const buckets = Array.from({ length: n }, (_, i) => ({ t: start + i * step, c: 0 }));
  sorted.forEach((t) => {
    const i = Math.floor((floor(t) - start) / step);
    if (i >= 0 && i < n) buckets[i].c += 1;
  });
  const max = Math.max(...buckets.map((b) => b.c), 1);
  const W = 640, H = 150, pad = 22, bw = (W - pad * 2) / n;
  const label = (t) => {
    const d = new Date(t);
    return hourly
      ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  };
  const every = Math.ceil(n / 8);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H + 24}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Registrations over time">
        <line x1={pad} y1={H} x2={W - pad} y2={H} stroke="var(--line)" />
        {buckets.map((b, i) => {
          const h = (b.c / max) * (H - 24);
          return (
            <g key={b.t}>
              <rect x={pad + i * bw + 1} y={H - h} width={Math.max(bw - 2, 1)} height={h} rx="2" fill="var(--navy)">
                <title>{`${label(b.t)}: ${b.c} registration${b.c === 1 ? '' : 's'}`}</title>
              </rect>
              {b.c > 0 && n <= 30 && <text x={pad + i * bw + bw / 2} y={H - h - 4} fontSize="10" textAnchor="middle" fill="var(--muted)">{b.c}</text>}
              {i % every === 0 && <text x={pad + i * bw + bw / 2} y={H + 15} fontSize="10" textAnchor="middle" fill="var(--muted)">{label(b.t)}</text>}
            </g>
          );
        })}
      </svg>
      <div className="muted small">{hourly ? 'Per hour' : 'Per day'} · {times.length} seat registrations in total (waitlist included)</div>
    </>
  );
}

export default function DashboardTab({ sem, semesters, depts, say, go }) {
  const data = useSemData(sem, say);
  const { dept } = useLookups(data, depts);
  const [prev, setPrev] = useState([]);
  const prevSem = useMemo(() => semesters.filter((s) => s.id < sem.id).sort((a, b) => b.id - a.id)[0] || null, [semesters, sem.id]);

  useEffect(() => {
    let live = true;
    setPrev([]);
    if (!prevSem) return undefined;
    must(supabase.from('enrollments').select('sid, full_name, department_id, status').eq('semester_id', prevSem.id))
      .then((rows) => { if (live) setPrev(rows); })
      .catch(() => {});
    return () => { live = false; };
  }, [prevSem]);

  const m = useMemo(() => {
    const counted = {};
    data.regs.forEach((r) => { if (r.status !== 'waitlist') (counted[r.sid] ||= new Set()).add(r.event_id); });
    data.leads.forEach((l) => { if (l.status === 'selected') (counted[l.sid] ||= new Set()).add(l.event_id); });
    const red = Object.fromEntries(data.reductions.map((r) => [r.sid, r]));
    const minFor = (sid) => (red[sid]?.status === 'approved' ? red[sid].requested_min : sem.min_events);
    const countFor = (sid) => counted[sid]?.size || 0;

    const active = data.enrollments.filter((e) => e.status === 'active');
    const met = active.filter((e) => countFor(e.sid) >= minFor(e.sid));
    const below = active.filter((e) => countFor(e.sid) < minFor(e.sid));

    // seats
    const eventRows = data.events.map((ev) => {
      const slots = (ev.event_slots || []).map((s) => {
        const taken = data.regs.filter((r) => r.event_id === ev.id && r.slot_department_id === s.department_id && r.status !== 'waitlist').length;
        const wait = data.regs.filter((r) => r.event_id === ev.id && r.slot_department_id === s.department_id && r.status === 'waitlist').length;
        return { dept: s.department_id, cap: s.capacity, taken, wait };
      });
      const capped = slots.filter((s) => s.cap !== null);
      const cap = capped.reduce((a, s) => a + s.cap, 0);
      const takenCapped = capped.reduce((a, s) => a + s.taken, 0);
      return {
        ev, slots, cap, takenCapped,
        taken: slots.reduce((a, s) => a + s.taken, 0),
        wait: slots.reduce((a, s) => a + s.wait, 0),
        unlimited: slots.some((s) => s.cap === null),
      };
    });
    const totalCap = eventRows.reduce((a, r) => a + r.cap, 0);
    const totalTakenCapped = eventRows.reduce((a, r) => a + r.takenCapped, 0);
    const seatsTaken = eventRows.reduce((a, r) => a + r.taken, 0);
    const waitTotal = eventRows.reduce((a, r) => a + r.wait, 0);

    // departments (skip combined groups)
    const deptRows = depts.filter((d) => !(d.covers || []).length).map((d) => {
      const all = data.enrollments.filter((e) => e.department_id === d.id);
      const act = all.filter((e) => e.status === 'active');
      const ok = act.filter((e) => countFor(e.sid) >= minFor(e.sid)).length;
      const avg = act.length ? act.reduce((a, e) => a + countFor(e.sid), 0) / act.length : 0;
      return { d, members: all.length, active: act.length, ok, avg };
    }).filter((r) => r.members > 0);

    // leadboard
    const leadRows = [];
    data.events.forEach((ev) => (ev.lead_positions || []).forEach((pos) => {
      const apps = data.leads.filter((l) => l.event_id === ev.id && l.position === pos);
      leadRows.push({ ev, pos, n: apps.length, selected: apps.filter((a) => a.status === 'selected').length, open: apps.filter((a) => a.status === 'applied').length });
    }));

    // progress vs last semester
    const have = new Set(data.enrollments.map((e) => e.sid));
    const expected = prev.filter((p) => p.status === 'active');
    const missing = expected.filter((p) => !have.has(p.sid));

    const pendingReq = data.reductions.filter((r) => r.status === 'pending').length;
    const times = data.regs.map((r) => new Date(r.created_at).getTime()).filter((t) => !Number.isNaN(t));

    return { counted, active, met, below, eventRows, totalCap, totalTakenCapped, seatsTaken, waitTotal, deptRows, leadRows, expected, missing, pendingReq, times };
  }, [data, depts, prev, sem.min_events]);

  if (data.loading) return <div className="muted">Loading…</div>;

  const win = windowState(sem);
  const winBadge = { before: ['amber', 'Not open yet'], open: ['green', 'Open'], closed: ['red', 'Closed'], none: ['', '—'] }[win];
  const emptyPos = m.leadRows.filter((r) => r.n === 0);
  const undecided = m.leadRows.reduce((a, r) => a + r.open, 0);
  const fullWithWait = m.eventRows.filter((r) => r.wait > 0);

  const todos = [
    m.pendingReq > 0 && { key: 'req', n: m.pendingReq, text: 'Requests to take fewer events are waiting for your decision', tab: 'requests', tone: 'amber' },
    m.below.length > 0 && { key: 'below', n: m.below.length, text: `Active members have not reached the minimum yet (${sem.min_events} events)`, tab: 'people', tone: 'amber' },
    m.missing.length > 0 && { key: 'miss', n: m.missing.length, text: `Active members from ${prevSem?.name} have not registered this semester`, tab: null, tone: 'amber' },
    undecided > 0 && { key: 'undec', n: undecided, text: 'Leadboard applications are still waiting for a decision', tab: 'lead', tone: 'blue' },
    emptyPos.length > 0 && { key: 'empty', n: emptyPos.length, text: 'Leadboard positions have no applicant yet', tab: 'lead', tone: 'blue' },
    fullWithWait.length > 0 && { key: 'wait', n: fullWithWait.length, text: 'Events have a waitlist (consider opening more seats)', tab: 'events', tone: 'blue' },
  ].filter(Boolean);

  const statusCount = (s) => data.enrollments.filter((e) => e.status === s).length;
  const total = data.enrollments.length;
  const base = Math.max(m.expected.length, 0);
  const progressTotal = Math.max(total + m.missing.length, 1);

  return (
    <div className="dash-grid">
      {/* KPIs */}
      <div className="card span-12 kpis">
        <Kpi value={total} label="Members registered" sub={base ? `${pct(base - m.missing.length, base)}% of last semester's active members` : null} />
        <Kpi value={`${pct(m.met.length, m.active.length)}%`} label="Met their minimum" sub={`${m.met.length} of ${m.active.length} active`} tone="green" />
        <Kpi value={m.below.length} label="Below the minimum" sub="active members" tone={m.below.length ? 'amber' : ''} />
        <Kpi value={m.totalCap ? `${pct(m.totalTakenCapped, m.totalCap)}%` : m.seatsTaken} label={m.totalCap ? 'Member seats filled' : 'Member seats taken'} sub={m.totalCap ? `${m.totalTakenCapped} of ${m.totalCap} limited seats` : null} />
        <Kpi value={data.leads.length} label="Leadboard applications" sub={`${data.leads.filter((l) => l.status === 'selected').length} selected`} />
      </div>

      {/* Needs attention */}
      <div className="card span-7">
        <div className="card-head">
          <h2>Needs attention</h2>
          <span className={`badge ${winBadge[0]}`}>Registration: {winBadge[1]}</span>
        </div>
        <div className="muted small" style={{ marginBottom: 8 }}>
          {fmtDateTime(sem.opens_at)} → {sem.closes_at ? fmtDateTime(sem.closes_at) : 'no closing time'}
        </div>
        {todos.length === 0 ? <div className="notice ok" style={{ margin: 0 }}>All clear. Nothing is waiting for you.</div> : (
          <div className="todo">
            {todos.map((t) => (
              <div className="todo-row" key={t.key}>
                <span className={`badge ${t.tone}`}>{t.n}</span>
                <span style={{ flex: 1 }}>{t.text}</span>
                {t.tab && <button className="ghost small" onClick={() => go(t.tab)}>View</button>}
              </div>
            ))}
          </div>
        )}
        {m.missing.length > 0 && (
          <details style={{ marginTop: 10 }}>
            <summary className="small" style={{ cursor: 'pointer' }}>Who has not registered yet ({m.missing.length})</summary>
            <div className="muted small" style={{ marginTop: 6 }}>
              {m.missing.map((p) => `${p.full_name} (${dept[p.department_id] || '—'})`).join(' · ')}
            </div>
          </details>
        )}
      </div>

      {/* Progress */}
      <div className="card span-5">
        <div className="card-head"><h2>Re-enroll progress</h2></div>
        <div className="stack">
          <div className="stack-seg green" style={{ width: `${pct(m.met.length, progressTotal)}%` }} title="Minimum met" />
          <div className="stack-seg amber" style={{ width: `${pct(total - m.met.length, progressTotal)}%` }} title="Registered, not done yet" />
          <div className="stack-seg grey" style={{ width: `${pct(m.missing.length, progressTotal)}%` }} title="Not registered yet" />
        </div>
        <div className="legend">
          <span><i className="dot green" />Done: {m.met.length}</span>
          <span><i className="dot amber" />Registered, not done: {total - m.met.length}</span>
          {prevSem && <span><i className="dot grey" />Not registered: {m.missing.length}</span>}
        </div>
        <div className="muted small" style={{ marginTop: 10 }}>
          Status chosen: Active {statusCount('active')} · Inactive {statusCount('inactive')} · Last day {statusCount('last_day')}
        </div>
        {!prevSem && <div className="muted small" style={{ marginTop: 6 }}>Create or keep last semester&apos;s data to see who has not registered yet.</div>}
      </div>

      {/* Event fill */}
      <div className="card span-12">
        <div className="card-head">
          <h2>Seats by event</h2>
          <button className="ghost small" onClick={() => go('overview')}>See who is in each event</button>
        </div>
        {m.eventRows.length === 0 && <div className="muted small">No events yet.</div>}
        {m.eventRows.map((r) => {
          const p = pct(r.takenCapped, r.cap);
          const tone = r.cap && p >= 100 ? 'red' : p >= 80 ? 'amber' : 'green';
          return (
            <div className="fill-row" key={r.ev.id}>
              <div className="fill-name">
                {r.ev.name}
                {r.ev.is_mandatory && <span className="badge red" style={{ marginLeft: 6 }}>Required</span>}
              </div>
              <div className="fill-bar">
                {r.cap > 0 ? <Bar value={r.takenCapped} max={r.cap} tone={tone} /> : <div className="muted small">{r.slots.length ? 'No seat limit' : 'No slots yet'}</div>}
                <div className="chips">
                  {r.slots.map((s) => (
                    <span key={s.dept} className={`chip ${s.cap !== null && s.taken >= s.cap ? 'full' : ''}`}>
                      {dept[s.dept]} {s.taken}/{s.cap === null ? '∞' : s.cap}{s.wait > 0 ? ` +${s.wait} waiting` : ''}
                    </span>
                  ))}
                </div>
              </div>
              <div className="fill-num">{r.cap > 0 ? `${p}%` : r.taken}<div className="muted small">{r.cap > 0 ? `${r.takenCapped}/${r.cap}` : 'taken'}</div></div>
            </div>
          );
        })}
      </div>

      {/* Departments */}
      <div className="card span-7">
        <div className="card-head"><h2>By department</h2></div>
        <div className="table-scroll" style={{ maxHeight: 360 }}>
          <table>
            <thead><tr><th>Department</th><th>Members</th><th>Avg events</th><th>Met minimum</th></tr></thead>
            <tbody>
              {m.deptRows.map((r) => (
                <tr key={r.d.id}>
                  <td>{r.d.name}</td>
                  <td>{r.members}<span className="muted small"> ({r.active} active)</span></td>
                  <td>{r.active ? r.avg.toFixed(1) : '–'}</td>
                  <td style={{ minWidth: 140 }}>
                    {r.active ? (<><Bar value={r.ok} max={r.active} tone="green" /><span className="small">{pct(r.ok, r.active)}% <span className="muted">({r.ok}/{r.active})</span></span></>) : '–'}
                  </td>
                </tr>
              ))}
              {m.deptRows.length === 0 && <tr><td colSpan="4" className="muted">Nobody has registered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Leadboard */}
      <div className="card span-5">
        <div className="card-head"><h2>Leadboard positions</h2><button className="ghost small" onClick={() => go('lead')}>Open</button></div>
        <div className="table-scroll" style={{ maxHeight: 360 }}>
          <table>
            <thead><tr><th>Position</th><th>Applied</th><th>Selected</th></tr></thead>
            <tbody>
              {m.leadRows.map((r) => (
                <tr key={`${r.ev.id}-${r.pos}`}>
                  <td>{r.pos}<div className="muted small">{r.ev.name}</div></td>
                  <td>{r.n === 0 ? <span className="badge amber">None</span> : r.n}</td>
                  <td>{r.selected}</td>
                </tr>
              ))}
              {m.leadRows.length === 0 && <tr><td colSpan="3" className="muted">No Leadboard positions.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Timeline */}
      <div className="card span-12">
        <div className="card-head"><h2>Registrations over time</h2></div>
        <Timeline times={m.times} />
      </div>
    </div>
  );
}
