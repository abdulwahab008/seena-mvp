import { describe, expect, it } from 'vitest';
import { buildCalendarFile, type CalendarFeedEvent } from './calendar-feed';

const base: CalendarFeedEvent = {
  event_id: '11111111-1111-4111-8111-111111111111',
  title: 'Parents Meeting',
  description: null,
  event_type: 'ptm',
  starts_at: '2026-12-15T04:30:00+00:00',
  ends_at: '2026-12-15T06:00:00+00:00',
  is_all_day: false,
  hijri_label: null,
  campus_name: 'Main Campus',
};
const NOW = new Date('2026-12-01T00:00:00Z');
const linesOf = (events: CalendarFeedEvent[]) => buildCalendarFile(events, NOW).split('\r\n');

// Audit CAL-01: the feed was five hours late for a timed event, and gave an all-day event the UTC date.
describe('the calendar file a parent subscribes to', () => {
  it('gives a timed event as the moment it happens (09:30 in Pakistan is 04:30 UTC)', () => {
    const lines = linesOf([base]);
    expect(lines).toContain('DTSTART:20261215T043000Z');
    expect(lines).toContain('DTEND:20261215T060000Z');
    expect(lines).toContain('X-WR-TIMEZONE:Asia/Karachi');
  });

  it('gives an all-day event its Pakistan day, and ends it the day after its last day', () => {
    // Saved the way the calendar screen saves a one-day holiday: the start of the day in Pakistan.
    const lines = linesOf([{ ...base, is_all_day: true, event_type: 'holiday', starts_at: '2026-12-24T19:00:00+00:00', ends_at: '2026-12-24T19:00:00+00:00' }]);
    expect(lines).toContain('DTSTART;VALUE=DATE:20261225');
    expect(lines).toContain('DTEND;VALUE=DATE:20261226');
  });

  it('keeps a break that ends at 23:59 inside its last day, across the year end', () => {
    const lines = linesOf([{ ...base, is_all_day: true, starts_at: '2026-12-28T19:00:00+00:00', ends_at: '2026-12-31T18:59:00+00:00' }]);
    expect(lines).toContain('DTSTART;VALUE=DATE:20261229');
    expect(lines).toContain('DTEND;VALUE=DATE:20270101');
  });

  it('escapes text and names the campus', () => {
    const lines = linesOf([{ ...base, title: 'Sports; day, one', hijri_label: '1 Shawwal', description: 'Bring water\nand a cap' }]);
    expect(lines).toContain('SUMMARY:[1 Shawwal] Sports\; day\\, one');
    expect(lines).toContain('DESCRIPTION:Bring water\\nand a cap | Campus: Main Campus');
    expect(lines).toContain('CATEGORIES:PTM');
    expect(lines).toContain('DTSTAMP:20261201T000000Z');
  });

  it('is a valid empty calendar when there is nothing to show', () => {
    expect(linesOf([])).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Classora//Campus Events Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Classora Campus Events',
      'X-WR-TIMEZONE:Asia/Karachi',
      'END:VCALENDAR',
    ]);
  });
});
