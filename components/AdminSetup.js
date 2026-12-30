'use client';

import { useEffect, useState } from 'react';
import { supabase, rpc, must } from '@/lib/supabase';
import { fromLocalInput, toLocalInput } from '@/lib/helpers';
import ImageField from '@/components/ImageField';

export default function AdminSetup({ semesters, depts, settings, say, reload, session, setSemId }) {
  return (
    <>
      <ClubBox settings={settings} say={say} reload={reload} />
      <DeptBox depts={depts} say={say} reload={reload} />
      <SemesterBox semesters={semesters} say={say} reload={reload} setSemId={setSemId} />
      <AdminsBox say={say} session={session} />
    </>
  );
}

function ClubBox({ settings, say, reload }) {
  const [f, setF] = useState(settings);
  useEffect(() => setF(settings), [settings]);
  const save = async () => {
    try {
      await must(supabase.from('settings').update({ club_name: f.club_name, welcome_text: f.welcome_text, done_text: f.done_text || '', over_text: f.over_text || '', logo_url: (f.logo_url || '').trim() }).eq('id', 1));
      say('Saved');
      reload();
    } catch (e) { say(e.message, true); }
  };
  return (
    <div className="card">
      <h2>Club</h2>
      <label>Club name</label>
      <input type="text" value={f.club_name || ''} onChange={(e) => setF({ ...f, club_name: e.target.value })} />
      <ImageField label="Club logo" hint="(not used by the current member page, which has its own built-in logo)" folder="logo" maxSide={400} value={f.logo_url || ''} onChange={(u) => setF({ ...f, logo_url: u })} say={say} />
      <label>Welcome message <span className="hint">(shown at the top of the member page)</span></label>
      <textarea value={f.welcome_text || ''} onChange={(e) => setF({ ...f, welcome_text: e.target.value })} />
      <label>Thank-you message <span className="hint">(shown at the bottom when a member registered exactly the minimum; leave empty for the default)</span></label>
      <textarea value={f.done_text || ''} placeholder="Thank you for re-enrolling! … " onChange={(e) => setF({ ...f, done_text: e.target.value })} />
      <label>Message for going beyond the minimum <span className="hint">(shown instead of the thank-you when a member registered MORE than the minimum; leave empty for the default)</span></label>
      <textarea value={f.over_text || ''} placeholder="Wow, you registered more than the minimum! …" onChange={(e) => setF({ ...f, over_text: e.target.value })} />
      <div className="actions"><button onClick={save}>Save</button></div>
    </div>
  );
}

function DeptBox({ depts, say, reload }) {
  const [name, setName] = useState('');
  const add = async () => {
    try {
      await must(supabase.from('departments').insert({ name: name.trim(), sort: depts.length + 1 }));
      setName('');
      reload();
    } catch (e) { say(e.message, true); }
  };
  const rename = async (d, value) => {
    if (!value.trim() || value === d.name) return;
    try { await must(supabase.from('departments').update({ name: value.trim() }).eq('id', d.id)); say('Renamed'); reload(); }
    catch (e) { say(e.message, true); }
  };
  const setCovers = async (d, id, on) => {
    const next = on ? [...new Set([...(d.covers || []), id])] : (d.covers || []).filter((x) => x !== id);
    try { await must(supabase.from('departments').update({ covers: next }).eq('id', d.id)); reload(); }
    catch (e) { say(e.message, true); }
  };
  const remove = async (d) => {
    if (!window.confirm(`Delete department "${d.name}"?`)) return;
    try { await must(supabase.from('departments').delete().eq('id', d.id)); reload(); }
    catch (e) { say('Cannot delete: this department is already used by members or events.', true); }
  };
  return (
    <div className="card">
      <h2>Departments</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Every club has its own structure. Add, rename or remove departments here; they appear in the member form and in the slot table of each event.</p>
      {depts.map((d) => (
        <div key={d.id} style={{ marginBottom: 10 }}>
          <div className="row" style={{ alignItems: 'center' }}>
            <input type="text" defaultValue={d.name} onBlur={(e) => rename(d, e.target.value)} />
            <div style={{ flex: '0 0 auto' }}><button className="danger small" onClick={() => remove(d)}>Delete</button></div>
          </div>
          <details style={{ marginTop: 4 }} open={(d.covers || []).length > 0}>
            <summary className="muted small" style={{ cursor: 'pointer' }}>
              {(d.covers || []).length ? `Combined group: also open to ${(d.covers || []).map((id) => depts.find((x) => x.id === id)?.name).filter(Boolean).join(' + ')}` : 'Make this a combined group (optional)'}
            </summary>
            <p className="muted small" style={{ margin: '6px 0' }}>
              Use this for a team that merges several departments in small events, for example <b>Program = Operation + Human Resources</b>.
              Members of the ticked departments can take its slots and apply for its Leadboard positions as their own department. A combined group is not offered in the member&apos;s own-department list.
            </p>
            {depts.filter((o) => o.id !== d.id && !(o.covers || []).length).map((o) => (
              <label key={o.id} className="check" style={{ display: 'inline-flex', marginRight: 14 }}>
                <input type="checkbox" checked={(d.covers || []).includes(o.id)} onChange={(e) => setCovers(d, o.id, e.target.checked)} /> {o.name}
              </label>
            ))}
          </details>
        </div>
      ))}
      <div className="row" style={{ marginTop: 10 }}>
        <input type="text" placeholder="New department name" value={name} onChange={(e) => setName(e.target.value)} />
        <div style={{ flex: '0 0 auto' }}><button disabled={!name.trim()} onClick={add}>Add department</button></div>
      </div>
    </div>
  );
}

function SemesterBox({ semesters, say, reload, setSemId }) {
  const [n, setN] = useState({ name: '', opens: '', closes: '', min: 3 });
  const add = async () => {
    try {
      const row = await must(
        supabase.from('semesters')
          .insert({ name: n.name.trim(), opens_at: fromLocalInput(n.opens), closes_at: fromLocalInput(n.closes), min_events: Number(n.min) || 3, is_current: semesters.length === 0 })
          .select().single()
      );
      setN({ name: '', opens: '', closes: '', min: 3 });
      await reload();
      setSemId(row.id);
      say('Semester created');
    } catch (e) { say(e.message, true); }
  };
  return (
    <div className="card">
      <h2>Semesters (re-enrollment rounds)</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Each semester is a separate round with its own events, registrations and Excel export. Members only see the <b>current</b> semester.
        Registration is open only between the opening and closing time; extend the closing time here if you need more time.
      </p>
      {semesters.map((s) => <SemesterRow key={s.id} s={s} say={say} reload={reload} />)}
      <div className="sep" style={{ margin: '14px 0' }} />
      <h3>New semester</h3>
      <div className="row">
        <div><label>Name</label><input type="text" placeholder="e.g. Sem A/2027" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} /></div>
        <div><label>Opens at</label><input type="datetime-local" value={n.opens} onChange={(e) => setN({ ...n, opens: e.target.value })} /></div>
        <div><label>Closes at</label><input type="datetime-local" value={n.closes} onChange={(e) => setN({ ...n, closes: e.target.value })} /></div>
        <div><label>Min events</label><input type="number" min="0" value={n.min} onChange={(e) => setN({ ...n, min: e.target.value })} /></div>
      </div>
      <div className="actions"><button disabled={!n.name.trim()} onClick={add}>Create semester</button></div>
    </div>
  );
}

function SemesterRow({ s, say, reload }) {
  const [f, setF] = useState({ name: s.name, opens: toLocalInput(s.opens_at), closes: toLocalInput(s.closes_at), min: s.min_events });
  useEffect(() => setF({ name: s.name, opens: toLocalInput(s.opens_at), closes: toLocalInput(s.closes_at), min: s.min_events }), [s]);
  const save = async () => {
    try {
      await must(supabase.from('semesters').update({ name: f.name.trim(), opens_at: fromLocalInput(f.opens), closes_at: fromLocalInput(f.closes), min_events: Number(f.min) || 0 }).eq('id', s.id));
      say('Saved'); reload();
    } catch (e) { say(e.message, true); }
  };
  const makeCurrent = async () => {
    try {
      await must(supabase.from('semesters').update({ is_current: false }).eq('is_current', true));
      await must(supabase.from('semesters').update({ is_current: true }).eq('id', s.id));
      say('Members now see this semester'); reload();
    } catch (e) { say(e.message, true); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete "${s.name}" with ALL its events and registrations? This cannot be undone. Export to Excel first.`)) return;
    try { await must(supabase.from('semesters').delete().eq('id', s.id)); say('Deleted'); reload(); }
    catch (e) { say(e.message, true); }
  };
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginBottom: 10 }}>
      <div className="row">
        <div><label>Name {s.is_current && <span className="badge green">current</span>}</label><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label>Opens at</label><input type="datetime-local" value={f.opens} onChange={(e) => setF({ ...f, opens: e.target.value })} /></div>
        <div><label>Closes at</label><input type="datetime-local" value={f.closes} onChange={(e) => setF({ ...f, closes: e.target.value })} /></div>
        <div><label>Min events</label><input type="number" min="0" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></div>
      </div>
      <div className="actions">
        <button className="small" onClick={save}>Save</button>
        {!s.is_current && <button className="ghost small" onClick={makeCurrent}>Make current</button>}
        <button className="danger small" onClick={remove}>Delete</button>
      </div>
    </div>
  );
}

function AdminsBox({ say, session }) {
  const [list, setList] = useState([]);
  const [f, setF] = useState({ email: '', title: '' });
  const load = async () => {
    try { setList(await must(supabase.from('admins').select('*').order('email'))); } catch (e) { say(e.message, true); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    try {
      await must(supabase.from('admins').insert({ email: f.email.trim().toLowerCase(), title: f.title.trim() }));
      setF({ email: '', title: '' }); load(); say('Added');
    } catch (e) { say(e.message, true); }
  };
  const remove = async (a) => {
    if (a.email.toLowerCase() === session.user.email.toLowerCase() && !window.confirm('This is your own account. Remove yourself?')) return;
    try { await must(supabase.from('admins').delete().eq('email', a.email)); load(); } catch (e) { say(e.message, true); }
  };
  return (
    <div className="card">
      <h2>Admins (Executive &amp; Management Board)</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Role names are free text, so every club can use its own structure. A person must also have a sign-in account (Supabase → Authentication → Users → Add user) using the same email.
      </p>
      <table>
        <thead><tr><th>Email</th><th>Role</th><th /></tr></thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.email}>
              <td>{a.email}</td><td>{a.title}</td>
              <td style={{ textAlign: 'right' }}><button className="danger small" onClick={() => remove(a)}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 10 }}>
        <input type="email" placeholder="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <input type="text" placeholder="Role (e.g. CFO)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <div style={{ flex: '0 0 auto' }}><button disabled={!f.email.trim()} onClick={add}>Add admin</button></div>
      </div>
    </div>
  );
}
