'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase, rpc, must } from '@/lib/supabase';
import AdminSetup from '@/components/AdminSetup';
import AdminEvents from '@/components/AdminEvents';
import OverviewTab from '@/components/AdminOverview';
import DashboardTab from '@/components/AdminDashboard';
import { PeopleTab, LeadTab, RequestsTab, ActivityTab } from '@/components/AdminPeople';

const NAV = [
  { items: [['dashboard', 'Dashboard']] },
  {
    title: 'Registrations',
    items: [['overview', 'Events overview'], ['people', 'Members'], ['lead', 'Leadboard'], ['requests', 'Requests']],
  },
  { title: 'Setup', items: [['events', 'Events & slots'], ['setup', 'Club setup']] },
  { title: 'Audit', items: [['activity', 'Activity log']] },
];

export default function AdminPage() {
  const [session, setSession] = useState(undefined); // undefined = still checking
  const [info, setInfo] = useState(null);
  const [login, setLogin] = useState({ email: '', password: '' });
  const [err, setErr] = useState('');
  const [claimTitle, setClaimTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);

  const [tab, setTab] = useState('dashboard');
  const [semesters, setSemesters] = useState([]);
  const [semId, setSemId] = useState(null);
  const [depts, setDepts] = useState([]);
  const [settings, setSettings] = useState({ club_name: '', welcome_text: '' });

  const [pendingReq, setPendingReq] = useState(0);
  const [menu, setMenu] = useState(false);

  const say = useCallback((msg, isErr = false) => {
    setToast({ msg, err: isErr });
    setTimeout(() => setToast(null), isErr ? 6000 : 2500);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s || null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const checkAdmin = useCallback(async () => {
    try {
      setInfo(await rpc('admin_status', {}));
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    if (session) checkAdmin();
    else setInfo(null);
  }, [session, checkAdmin]);

  const loadBasics = useCallback(async () => {
    try {
      const [sems, d, s] = await Promise.all([
        must(supabase.from('semesters').select('*').order('id', { ascending: false })),
        must(supabase.from('departments').select('*').order('sort').order('name')),
        must(supabase.from('settings').select('*').eq('id', 1).maybeSingle()),
      ]);
      setSemesters(sems);
      setDepts(d);
      if (s) setSettings(s);
      setSemId((cur) => cur ?? (sems.find((x) => x.is_current) || sems[0])?.id ?? null);
    } catch (e) {
      say(e.message, true);
    }
  }, [say]);

  useEffect(() => {
    if (info?.is_admin) loadBasics();
  }, [info, loadBasics]);

  useEffect(() => {
    if (!semId || !info?.is_admin) return;
    supabase.from('reduction_requests').select('id', { count: 'exact', head: true }).eq('semester_id', semId).eq('status', 'pending')
      .then(({ count }) => setPendingReq(count || 0));
  }, [semId, tab, info]);

  const doLogin = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const { error } = await supabase.auth.signInWithPassword(login);
    if (error) setErr(error.message);
    setBusy(false);
  };

  const claim = async () => {
    try {
      await rpc('claim_first_admin', { p_title: claimTitle.trim() });
      await checkAdmin();
    } catch (e) {
      setErr(e.message);
    }
  };

  // ---------- screens ----------
  if (session === undefined) return <div className="wrap">Loading…</div>;

  if (!session)
    return (
      <div className="wrap" style={{ maxWidth: 420 }}>
        <div className="card">
          <h2>Admin sign in</h2>
          <form onSubmit={doLogin}>
            <label>Email</label>
            <input type="email" value={login.email} onChange={(e) => setLogin({ ...login, email: e.target.value })} required />
            <label>Password</label>
            <input type="password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} required />
            {err && <div className="notice error" style={{ marginTop: 12 }}>{err}</div>}
            <div className="actions"><button disabled={busy}>Sign in</button></div>
          </form>
          <p className="muted small">Accounts are created by the club admin in Supabase (see README).</p>
        </div>
      </div>
    );

  if (!info) return <div className="wrap">{err ? <div className="notice error">{err}</div> : 'Checking your access…'}</div>;

  if (!info.is_admin)
    return (
      <div className="wrap" style={{ maxWidth: 520 }}>
        <div className="card">
          <h2>No admin access</h2>
          <p>You are signed in as <b>{session.user.email}</b>, but this account is not on the admin list.</p>
          {info.can_claim && (
            <>
              <div className="notice info">The admin list is empty. You can become the first admin of this club app.</div>
              <label>Your role in the club (e.g. President)</label>
              <input value={claimTitle} onChange={(e) => setClaimTitle(e.target.value)} placeholder="President" />
              <div className="actions" style={{ marginBottom: 12 }}>
                <button onClick={claim}>Make me the first admin</button>{' '}
                <button className="ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
              </div>
            </>
          )}
          {!info.can_claim && <button className="ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>}
          {err && <div className="notice error" style={{ marginTop: 12 }}>{err}</div>}
        </div>
      </div>
    );

  const sem = semesters.find((s) => s.id === semId) || null;
  const common = { sem, semesters, depts, say, reload: loadBasics };

  const pick = (k) => { setTab(k); setMenu(false); };

  return (
    <>
      <div className="topbar">
        <button className="ghost small menu-btn" onClick={() => setMenu((v) => !v)} aria-label="Menu">☰</button>
        <div className="brand"><span>{settings.club_name || 'Club'}</span> Admin</div>
        <div className="top-semester">
          <select value={semId ?? ''} onChange={(e) => setSemId(Number(e.target.value))} aria-label="Semester">
            {semesters.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{s.is_current ? ' (current)' : ''}</option>
            ))}
          </select>
        </div>
        <div className="top-right">
          <a href="/">Member page</a>
          <span className="top-email">{session.user.email}</span>
          <button className="ghost small" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
      <div className="admin-shell">
        <nav className={`side ${menu ? 'open' : ''}`}>
          {NAV.map((g, gi) => (
            <div key={gi} className="side-group">
              {g.title && <div className="side-title">{g.title}</div>}
              {g.items.map(([k, l]) => (
                <button key={k} className={`side-item ${tab === k ? 'on' : ''}`} onClick={() => pick(k)}>
                  {l}
                  {k === 'requests' && pendingReq > 0 && <span className="badge amber">{pendingReq}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <main className="main">
          {!sem && tab !== 'setup' && (
            <div className="notice info">Create your first semester under “Club setup”.</div>
          )}
          {tab === 'setup' && <AdminSetup {...common} settings={settings} session={session} setSemId={setSemId} />}
          {sem && tab === 'dashboard' && <DashboardTab {...common} go={pick} />}
          {sem && tab === 'overview' && <OverviewTab {...common} />}
          {sem && tab === 'people' && <PeopleTab {...common} />}
          {sem && tab === 'lead' && <LeadTab {...common} />}
          {sem && tab === 'requests' && <RequestsTab {...common} />}
          {sem && tab === 'events' && <AdminEvents {...common} />}
          {sem && tab === 'activity' && <ActivityTab {...common} />}
        </main>
      </div>
      {toast && <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.msg}</div>}
    </>
  );
}
