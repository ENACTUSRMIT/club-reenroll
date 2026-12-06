export const STATUS_LABEL = {
  active: 'Active next semester',
  inactive: 'Inactive next semester',
  last_day: 'Last day at the club',
};

export const REG_LABEL = {
  confirmed: 'Confirmed',
  pending_cross: 'Waiting for approval',
  waitlist: 'Waitlist',
};

export function fmtDateTime(iso) {
  if (!iso) return 'not set';
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

// ISO string <-> value of <input type="datetime-local"> (local time zone)
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fromLocalInput(v) {
  return v ? new Date(v).toISOString() : null;
}

export function windowState(sem, now = Date.now()) {
  if (!sem) return 'none';
  if (!sem.opens_at || now < new Date(sem.opens_at).getTime()) return 'before';
  if (sem.closes_at && now > new Date(sem.closes_at).getTime()) return 'closed';
  return 'open';
}

export function countdown(ms) {
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s % 60}s`;
  return `${m}m ${s % 60}s`;
}

export function normSid(s) {
  return (s || '').replace(/\s+/g, '').toUpperCase();
}
