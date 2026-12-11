import { describe, expect, it } from 'vitest';
import { segmentFilterMatches, segmentRuleLabel, SEGMENT_TYPES, toSegmentRow } from './segment-types';

const row = (segment_type: string, definition: unknown = {}) => ({
  id: 's1',
  tenant_id: 't1',
  campus_id: null,
  name: 'All parents',
  description: null,
  segment_type,
  definition: definition as never,
  is_active: true,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
});

describe('audience segment kinds', () => {
  it('offers only the kinds the database accepts', () => {
    // supabase/migrations/20260801400000_dynamic_audience_segments.sql, check on segment_type
    expect([...SEGMENT_TYPES]).toEqual(['defaulters', 'absent_today', 'class_level', 'bus_route', 'custom_filter']);
  });

  it('files every kind but the two named ones under Other', () => {
    expect(segmentFilterMatches('other', 'class_level')).toBe(true);
    expect(segmentFilterMatches('other', 'custom_filter')).toBe(true);
    expect(segmentFilterMatches('other', 'defaulters')).toBe(false);
    expect(segmentFilterMatches('defaulters', 'defaulters')).toBe(true);
    expect(segmentFilterMatches('all', 'bus_route')).toBe(true);
  });

  it('reads a row with an unknown kind or a non-object definition safely', () => {
    expect(toSegmentRow(row('something_new')).segment_type).toBe('custom_filter');
    expect(toSegmentRow(row('class_level', [1, 2])).definition).toEqual({});
    expect(toSegmentRow(row('defaulters', { min_dues_pkr: 5000 })).definition).toEqual({ min_dues_pkr: 5000 });
  });

  it('describes each rule in words', () => {
    expect(segmentRuleLabel('class_level', {})).toBe('Every enrolled student');
    expect(segmentRuleLabel('class_level', { class_level_id: 'c1' })).toBe('One class or section');
    expect(segmentRuleLabel('custom_filter', { filter_type: 'circular_unread' })).toBe('Parents who have not read a circular');
  });
});
