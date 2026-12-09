import { dayName } from '@/lib/school-days';

export type CheckIssue = {
  severity: string;
  code: string;
  detail: string;
  staff_id: string | null;
  section_id: string | null;
  room_id: string | null;
  weekday: number | null;
  period_no: number | null;
};

export type CheckGroup = 'clash' | 'timing' | 'teacher' | 'room';

type Names = { teacher: (id: string | null) => string; section: (id: string | null) => string; room: (id: string | null) => string };

const when = (i: CheckIssue) => (i.weekday !== null && i.period_no !== null ? `${dayName(i.weekday)} period ${i.period_no}` : i.detail);
const limit = (detail: string) => detail.match(/^(\d+) > (\d+)/)?.slice(1) ?? ['?', '?'];

// The timetable check's findings in plain words, each in the group the check panel shows it under.
export function describeIssue(i: CheckIssue, n: Names): { group: CheckGroup; text: string } {
  switch (i.code) {
    case 'TEACHER_CLASH':
      return { group: 'clash', text: `${n.teacher(i.staff_id)} has two classes at once: ${when(i)}` };
    case 'ROOM_CLASH':
      return { group: 'clash', text: `Room ${n.room(i.room_id)} has two classes at once: ${when(i)}` };
    case 'OUTSIDE_TIMING':
      return { group: 'timing', text: `${n.section(i.section_id)}: lesson on ${when(i)}, but ${i.detail}` };
    case 'SLOT_UNASSIGNED':
      return { group: 'teacher', text: `${n.section(i.section_id)}: no teacher on ${when(i)}` };
    case 'TEACHER_OVERLOADED': {
      const [have, most] = limit(i.detail);
      const day = i.detail.split(', ')[1];
      return { group: 'teacher', text: `${n.teacher(i.staff_id)} has ${have} periods${day ? ` on ${day}` : ''} (most allowed ${most})` };
    }
    case 'TEACHER_CONSECUTIVE': {
      const [have, most] = limit(i.detail);
      return { group: 'teacher', text: `${n.teacher(i.staff_id)} teaches ${have} periods in a row (most allowed ${most})` };
    }
    case 'TEACHER_DAY_OFF':
      return { group: 'teacher', text: `${n.teacher(i.staff_id)} doesn't come in on ${i.weekday !== null ? dayName(i.weekday) : 'that day'}, but has ${n.section(i.section_id)} on ${when(i)}` };
    case 'ISOLATED_FREE_PERIOD':
      return { group: 'teacher', text: `${n.teacher(i.staff_id)} has a single free period between classes: ${i.detail}` };
    case 'ROOM_OVER_CAPACITY': {
      const [students, seats] = limit(i.detail);
      return { group: 'room', text: `Room ${n.room(i.room_id)} has ${students} students for ${seats} seats: ${when(i)}` };
    }
    default:
      return { group: i.severity === 'ERROR' ? 'clash' : 'teacher', text: i.detail };
  }
}
