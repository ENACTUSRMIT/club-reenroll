'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase, rpc, must } from '@/lib/supabase';
import ImageField from '@/components/ImageField';

export default function AdminEvents({ sem, semesters, depts, say }) {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [copyFrom, setCopyFrom] = useState('');

  const load = useCallback(async () => {
    try {
      setEvents(await must(supabase.from('events').select('*, event_slots(*)').eq('semester_id', sem.id).order('sort').order('id')));
    } catch (e) { say(e.message, true); }
    setLoading(false);
  }, [sem.id, say]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  const add = async () => {
    try {
      await must(supabase.from('events').insert({
        semester_id: sem.id, name: 'New event', lead_positions: ['Project Leader', 'Project Coordinator'], sort: events.length + 1,
      }));
      load();
    } catch (e) { say(e.message, true); }
  };

  const copy = async () => {
    if (!copyFrom) return;
    try {
      const n = await rpc('admin_copy_events', { p_from: Number(copyFrom), p_to: sem.id });
      say(`Copied ${n} events`);
      setCopyFrom('');
      load();
    } catch (e) { say(e.message, true); }
  };

  const others = semesters.filter((s) => s.id !== sem.id);

  return (
    <>
      <div className="card">
        <h2>Events of {sem.name}</h2>
        <p className="muted small" style={{ marginTop: 0 }}>
          For every event, tick the departments that may join as Members and set how many slots each has (blank = unlimited).
          A department without a tick cannot join. Leadboard positions are open to everyone; the Executive Board chooses among the applicants.
        </p>
        <div className="actions">
          <button onClick={add}>+ Add event</button>
          {others.length > 0 && (
            <>
              <select style={{ width: 'auto' }} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                <option value="">Copy all events from…</option>
                {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button className="ghost" disabled={!copyFrom} onClick={copy}>Copy</button>
            </>
          )}
        </div>
      </div>
      {loading && <div className="muted">Loading…</div>}
      {events.map((ev) => (
        <EventEditor key={ev.id + '-' + JSON.stringify(ev.event_slots)} ev={ev} depts={depts} say={say} onChange={load} />
      ))}
    </>
  );
}

function EventEditor({ ev, depts, say, onChange }) {
  const [f, setF] = useState({
    name: ev.name, description: ev.description, image_url: ev.image_url, is_mandatory: ev.is_mandatory,
    positions: (ev.lead_positions || []).join(', '), sort: ev.sort,
  });
  const [open, setOpen] = useState(false);
  const [slots, setSlots] = useState(() =>
    Object.fromEntries(depts.map((d) => {
      const s = ev.event_slots.find((x) => x.department_id === d.id);
      return [d.id, { on: !!s, cap: s && s.capacity !== null ? String(s.capacity) : '' }];
    }))
  );

  const save = async () => {
    try {
      const positions = f.positions.split(',').map((p) => p.trim()).filter(Boolean);
      await must(supabase.from('events').update({
        name: f.name.trim(), description: f.description, image_url: f.image_url.trim(),
        is_mandatory: f.is_mandatory, lead_positions: positions, sort: Number(f.sort) || 0,
      }).eq('id', ev.id));
      for (const d of depts) {
        const s = slots[d.id];
        if (s.on) {
          await must(supabase.from('event_slots').upsert(
            { event_id: ev.id, department_id: d.id, capacity: s.cap === '' ? null : Math.max(0, Number(s.cap)) },
            { onConflict: 'event_id,department_id' }
          ));
        } else {
          await must(supabase.from('event_slots').delete().eq('event_id', ev.id).eq('department_id', d.id));
        }
      }
      say('Event saved');
      onChange();
    } catch (e) { say(e.message, true); }
  };

  const remove = async () => {
    const regs = await supabase.from('registrations').select('id', { count: 'exact', head: true }).eq('event_id', ev.id);
    const n = regs.count || 0;
    if (!window.confirm(`Delete "${ev.name}"${n ? ` and its ${n} registrations` : ''}? This cannot be undone.`)) return;
    try { await must(supabase.from('events').delete().eq('id', ev.id)); say('Event deleted'); onChange(); }
    catch (e) { say(e.message, true); }
  };

  const totalSlots = depts.reduce((sum, d) => sum + (slots[d.id].on && slots[d.id].cap !== '' ? Number(slots[d.id].cap) : 0), 0);
  const anyUnlimited = depts.some((d) => slots[d.id].on && slots[d.id].cap === '');

  return (
    <div className="card">
      <div className="title" style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0 }}>{ev.name} {ev.is_mandatory && <span className="badge red">Required</span>}</h3>
          <span className="muted small">
            {anyUnlimited ? 'Unlimited member slots' : `${totalSlots} member slots`} | Leadboard: {(ev.lead_positions || []).join(', ') || 'none'}
          </span>
        </div>
        <button className="ghost small" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</button>
      </div>

      {open && (
        <div style={{ marginTop: 8 }}>
          <div className="row">
            <div style={{ flex: '3 1 260px' }}><label>Event name</label><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div style={{ flex: '0 1 100px' }}><label>Order</label><input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} /></div>
          </div>
          <label>Description</label>
          <textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} style={{ minHeight: 120 }} />
          <ImageField label="Event picture" hint="(optional) Best size: 1200 × 600 px (landscape 2:1). Other shapes get cropped from the edges." folder="events" maxSide={1200} value={f.image_url} onChange={(u) => setF({ ...f, image_url: u })} say={say} />
          <label>Leadboard positions <span className="hint">(comma separated, leave empty if the event has none)</span></label>
          <input type="text" value={f.positions} onChange={(e) => setF({ ...f, positions: e.target.value })} />
          <label className="check" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={f.is_mandatory} onChange={(e) => setF({ ...f, is_mandatory: e.target.checked })} /> Required event (members are reminded to join)
          </label>

          <label>Member slots by department</label>
          <div className="grid-slots">
            <span className="sub">Department</span><span className="sub">Allowed</span><span className="sub">Slots</span>
            {depts.map((d) => (
              <FragmentRow key={d.id} d={d} s={slots[d.id]} set={(v) => setSlots({ ...slots, [d.id]: v })} />
            ))}
          </div>
          <div className="actions">
            <button onClick={save}>Save event</button>
            <button className="danger" onClick={remove}>Delete event</button>
          </div>
        </div>
      )}
    </div>
  );
}

function FragmentRow({ d, s, set }) {
  return (
    <>
      <span>{d.name}</span>
      <input type="checkbox" checked={s.on} onChange={(e) => set({ ...s, on: e.target.checked })} />
      <input type="number" min="0" placeholder="unlimited" disabled={!s.on} value={s.cap} onChange={(e) => set({ ...s, cap: e.target.value })} />
    </>
  );
}
