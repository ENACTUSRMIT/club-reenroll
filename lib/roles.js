import { REG_LABEL } from '@/lib/helpers';

export const LEAD_LABEL = { applied: 'Applied', selected: 'Selected', rejected: 'Not selected' };

// One entry per member and event: the Member registration (if any) and the Leadboard applications (if any).
export function roleMap(regs, leads) {
  const map = new Map();
  const get = (sid, eventId) => {
    const k = `${sid}|${eventId}`;
    if (!map.has(k)) map.set(k, { reg: null, leads: [] });
    return map.get(k);
  };
  regs.forEach((r) => { get(r.sid, r.event_id).reg = r; });
  leads.forEach((l) => { get(l.sid, l.event_id).leads.push(l); });
  return map;
}

// Readable roles of one entry, e.g. "Member (Finance and Logistics) + Leadboard: Project Leader (Selected)".
export function roleParts(entry, deptName) {
  if (!entry) return [];
  const parts = [];
  if (entry.reg) {
    const r = entry.reg;
    parts.push({
      kind: 'member',
      tone: r.status === 'confirmed' ? 'green' : 'blue',
      short: r.status === 'confirmed' ? 'Member' : REG_LABEL[r.status],
      text: r.status === 'confirmed' ? `Member (${deptName[r.slot_department_id] || ''})` : `Member, ${REG_LABEL[r.status].toLowerCase()} (${deptName[r.slot_department_id] || ''})`,
    });
  }
  entry.leads.forEach((l) => {
    parts.push({
      kind: 'lead',
      tone: l.status === 'selected' ? 'green' : l.status === 'rejected' ? 'red' : 'amber',
      short: `${l.position}${l.status === 'applied' ? '' : ` · ${LEAD_LABEL[l.status]}`}`,
      text: `Leadboard: ${l.position} (${LEAD_LABEL[l.status]})`,
    });
  });
  return parts;
}

export const roleText = (parts) => parts.map((p) => p.text).join(' + ');
