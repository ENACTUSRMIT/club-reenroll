import { REG_LABEL, STATUS_LABEL } from '@/lib/helpers';

// Builds one Excel file for a semester: Members, Registrations, Leadboard, Requests.
export async function exportSemester({ sem, depts, enrollments, regs, leads, reductions, events, counted, minFor }) {
  const { default: writeExcelFile } = await import('write-excel-file/browser');

  const dept = Object.fromEntries(depts.map((d) => [d.id, d.name]));
  const event = Object.fromEntries(events.map((e) => [e.id, e.name]));
  const person = Object.fromEntries(enrollments.map((e) => [e.sid, e]));
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB') : '');

  const head = (labels) => labels.map((value) => ({ value, fontWeight: 'bold' }));
  const cell = (v) => (v === undefined || v === null || v === '' ? null : { value: v });
  const sheetRows = (labels, rows) => [head(labels), ...rows.map((r) => r.map(cell))];

  const membersRows = enrollments.map((e) => {
    const c = counted[e.sid]?.size || 0;
    const m = minFor(e.sid);
    const mine = regs.filter((r) => r.sid === e.sid && r.status !== 'waitlist').map((r) => event[r.event_id]);
    return [
      e.sid, e.full_name, e.email, dept[e.department_id], e.semester_no ?? '', STATUS_LABEL[e.status],
      e.status === 'active' ? c : '', e.status === 'active' ? m : '',
      e.status === 'active' ? (c >= m ? 'Yes' : 'No') : '', mine.join(', '), when(e.updated_at),
    ];
  });

  const regRows = regs.map((r) => {
    const p = person[r.sid] || {};
    return [
      event[r.event_id], r.sid, p.full_name, dept[p.department_id], dept[r.slot_department_id],
      REG_LABEL[r.status], r.is_cross ? 'Yes' : '', r.cross_reason, when(r.created_at),
    ];
  });

  const leadRows = leads.map((l) => {
    const p = person[l.sid] || {};
    return [event[l.event_id], l.position, l.sid, p.full_name, dept[p.department_id], l.status];
  });

  const redRows = reductions.map((r) => {
    const p = person[r.sid] || {};
    return [r.sid, p.full_name, dept[p.department_id], r.requested_min, r.reason, r.status];
  });

  const file = `${sem.name.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'semester'} - re-enrollment.xlsx`;
  await writeExcelFile(
    [
      {
        sheet: 'Members',
        data: sheetRows(['SID', 'Full name', 'Email', 'Department', 'Semester #', 'Status', 'Events joined', 'Minimum', 'Minimum met', 'Events', 'Last updated'], membersRows),
      },
      {
        sheet: 'Registrations',
        data: sheetRows(['Event', 'SID', 'Full name', 'Member department', 'Slot of department', 'Status', 'Cross role', 'Cross-role reason', 'Registered at'], regRows),
      },
      { sheet: 'Leadboard', data: sheetRows(['Event', 'Position', 'SID', 'Full name', 'Department', 'Result'], leadRows) },
      { sheet: 'Reduction requests', data: sheetRows(['SID', 'Full name', 'Department', 'Asks for', 'Reason', 'Decision'], redRows) },
    ],
    { worker: false }
  ).toFile(file);
}
