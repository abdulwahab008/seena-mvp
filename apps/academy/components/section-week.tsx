import { dayName, sortDays } from '@/lib/school-days';

export type WeekSlot = {
  slot_id: string;
  weekday: number;
  period_no: number;
  subject_name_en: string;
  teacher_name: string | null;
  room_code: string | null;
};

export type WeekTime = { weekday: number; period_no: number | null; start_time: string | null; end_time: string | null };

export type Week = { slots: WeekSlot[]; times: WeekTime[]; holidays: { weekday: number; name: string }[] };

const hm = (t: string) => t.slice(0, 5);

// One section's week: the section's own school days, each day's own times, every lesson in a cell
// (an elective block has several), and a mark where a day has no such period.
/** The words on the grid. Left out, they are English (the staff and student screens). */
export type WeekWords = {
  period: string;
  holiday: string;
  holidayNamed: (name: string) => string;
  free: string;
  day: (weekday: number) => string;
  noPeriod: (day: string, period: number) => string;
};

const ENGLISH: WeekWords = {
  period: 'Period',
  holiday: 'Holiday',
  holidayNamed: (name) => `Holiday: ${name}`,
  free: 'Free',
  day: dayName,
  noPeriod: (day, period) => `${day} has no period ${period}`,
};

export function SectionWeek({ week: { slots, times, holidays }, cellTestId, words = ENGLISH }: { week: Week; cellTestId: string; words?: WeekWords }) {
  const days = sortDays([...times.map((t) => t.weekday), ...slots.map((s) => s.weekday)]);
  const periods = Array.from(new Set([...times.flatMap((t) => (t.period_no === null ? [] : [t.period_no])), ...slots.map((s) => s.period_no)])).sort((a, b) => a - b);
  const timeOf = (w: number, p: number) => times.find((t) => t.weekday === w && t.period_no === p);
  const dayTimed = (w: number) => times.some((t) => t.weekday === w && t.period_no !== null);
  const holidayOn = (w: number) => holidays.find((h) => h.weekday === w)?.name;

  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50">
            <th scope="col" className="p-2 text-start font-medium">{words.period}</th>
            {days.map((w) => (
              <th scope="col" key={w} className="min-w-[120px] p-2 text-start font-medium">
                {words.day(w)}
                {holidayOn(w) && <span className="block text-xs font-normal text-amber-700">{words.holidayNamed(holidayOn(w) ?? '')}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {periods.map((p) => (
            <tr key={p} className="border-b last:border-0">
              <td className="p-2 font-medium text-muted-foreground">{p}</td>
              {days.map((w) => {
                const here = slots.filter((s) => s.weekday === w && s.period_no === p);
                const time = timeOf(w, p);
                const noPeriod = dayTimed(w) && !time;
                return (
                  <td key={w} data-testid={`${cellTestId}-${w}-${p}`} className={noPeriod ? 'bg-muted/40 p-2 align-top' : 'p-2 align-top'}>
                    {time?.start_time && time.end_time && (
                      <p className="text-[11px] text-muted-foreground">
                        {hm(time.start_time)}–{hm(time.end_time)}
                      </p>
                    )}
                    {holidayOn(w) ? (
                      <span className="text-xs text-amber-700">{words.holiday}</span>
                    ) : here.length > 0 ? (
                      <div className="space-y-1">
                        {here.map((s) => (
                          <div key={s.slot_id} className="space-y-0.5">
                            <p className="font-medium">{s.subject_name_en}</p>
                            {(s.teacher_name || s.room_code) && (
                              <p className="text-xs text-muted-foreground">{[s.teacher_name, s.room_code].filter(Boolean).join(' · ')}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : noPeriod ? (
                      <span className="text-xs text-muted-foreground" title={words.noPeriod(words.day(w), p)}>
                        —
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">{words.free}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
