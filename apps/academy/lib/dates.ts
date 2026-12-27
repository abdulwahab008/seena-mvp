// Schools run on Pakistan wall-clock time. `toISOString()` is UTC, which is still "yesterday"
// between 00:00 and 05:00 PKT, so every calendar date the app derives from "now" goes through here.
export const SCHOOL_TIME_ZONE = 'Asia/Karachi';

export const toPkDate = (d: Date): string => d.toLocaleDateString('en-CA', { timeZone: SCHOOL_TIME_ZONE });

export const todayPk = (): string => toPkDate(new Date());

// One way to show dates everywhere: "06 Nov 2026", "06 Nov 2026, 14:05", in Pakistan time.
// toLocaleDateString() with no arguments printed 11/20/2026 on one screen and 20/11/2026 on another,
// depending on the browser, and differed between the server render and the client.
export const formatDatePk = (value: string | number | Date): string =>
  new Date(value).toLocaleDateString('en-GB', { timeZone: SCHOOL_TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric' });

export const formatDateTimePk = (value: string | number | Date): string =>
  new Date(value).toLocaleString('en-GB', {
    timeZone: SCHOOL_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

export const formatTimePk = (value: string | number | Date, withSeconds = false): string =>
  new Date(value).toLocaleTimeString('en-GB', {
    timeZone: SCHOOL_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds && { second: '2-digit' }),
    hour12: false,
  });

// A date-and-time field holds "2026-12-15T09:00" with no time zone. For a school that is Pakistan
// time, wherever the server or the browser happens to be (audit CAL-01: the calendar saved it as
// UTC, so 09:00 was shown as 14:00). Pakistan keeps one offset all year.
const PK_OFFSET = '+05:00';
const DATE_TIME_FIELD = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** What a date-and-time field holds, as the moment it means in Pakistan. Null when it is not a date and time. */
export const pkDateTimeInputToIso = (typed: string | null | undefined): string | null => {
  if (!typed || !DATE_TIME_FIELD.test(typed)) return null;
  const at = new Date(`${typed}:00${PK_OFFSET}`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
};

/** A saved moment as a date-and-time field shows it ("2026-12-15T09:00"), in Pakistan time. */
export const toPkDateTimeInput = (value: string | number | Date): string => {
  const at = new Date(value);
  return `${toPkDate(at)}T${formatTimePk(at)}`;
};

/** The day after a "YYYY-MM-DD" date. Calendar files give the end of an all-day event as the day after its last day. */
export const dayAfter = (date: string): string => {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
};
