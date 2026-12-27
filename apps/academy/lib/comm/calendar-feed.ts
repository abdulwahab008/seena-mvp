// The calendar file (.ics, RFC 5545) a parent's phone subscribes to. The route that serves it only
// checks the link's token and hands the events here, so the layout of the file can be tested.
import { dayAfter, toPkDate, SCHOOL_TIME_ZONE } from '@/lib/dates';

export type CalendarFeedEvent = {
  event_id: string;
  title: string;
  description: string | null;
  event_type: string;
  starts_at: string;
  ends_at: string;
  is_all_day: boolean;
  hijri_label: string | null;
  campus_name: string | null;
};

// A timed event is one moment everywhere, so it goes out in UTC and the phone shows it in its own zone.
const icsDateTime = (value: string | Date): string =>
  // YYYYMMDDTHHMMSSZ
  new Date(value).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

// An all-day event is a day at the school, so its date is the Pakistan date (audit CAL-01: the UTC
// date is the day before for anything saved between midnight and 05:00 Pakistan time).
const icsDate = (date: string): string => date.replace(/-/g, '');

function escapeIcsText(text: string): string {
  if (!text) return '';
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function buildCalendarFile(events: CalendarFeedEvent[], now: Date = new Date()): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Classora//Campus Events Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Classora Campus Events',
    `X-WR-TIMEZONE:${SCHOOL_TIME_ZONE}`,
  ];
  const stamp = icsDateTime(now);

  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    // The address part is only a label that keeps the id unique; phones that already subscribed
    // know each event by this id, so it does not change.
    lines.push(`UID:${ev.event_id}@academy.seena.test`);
    lines.push(`DTSTAMP:${stamp}`);

    if (ev.is_all_day) {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(toPkDate(new Date(ev.starts_at)))}`);
      // For all-day events the end is exclusive: the day after the last day.
      lines.push(`DTEND;VALUE=DATE:${icsDate(dayAfter(toPkDate(new Date(ev.ends_at))))}`);
    } else {
      lines.push(`DTSTART:${icsDateTime(ev.starts_at)}`);
      lines.push(`DTEND:${icsDateTime(ev.ends_at)}`);
    }

    const titlePrefix = ev.hijri_label ? `[${ev.hijri_label}] ` : '';
    lines.push(`SUMMARY:${escapeIcsText(titlePrefix + ev.title)}`);

    let desc = ev.description || '';
    if (ev.campus_name) desc += (desc ? ' | ' : '') + `Campus: ${ev.campus_name}`;
    if (desc) lines.push(`DESCRIPTION:${escapeIcsText(desc)}`);

    lines.push(`CATEGORIES:${escapeIcsText(ev.event_type.toUpperCase())}`);
    lines.push('STATUS:CONFIRMED');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
