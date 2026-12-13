import type { Json, Tables } from '@/lib/database.types';

/**
 * The kinds of audience segment, exactly as the database's check on message_segment.segment_type
 * allows them. The screen used to offer a "custom" kind the database refuses, so saving one always
 * failed (audit DB-16: found when the casts around these reads were removed).
 */
export const SEGMENT_TYPES = [
  'defaulters',
  'absent_today',
  'class_level',
  'bus_route',
  'custom_filter',
] as const;
export type SegmentType = (typeof SEGMENT_TYPES)[number];

/** What the screen's type filter offers: the two named kinds, and every other kind together. */
export type SegmentTypeFilter = 'all' | 'defaulters' | 'absent_today' | 'other';

export function isSegmentType(value: string): value is SegmentType {
  return (SEGMENT_TYPES as readonly string[]).includes(value);
}

export function segmentFilterMatches(filter: SegmentTypeFilter, type: SegmentType): boolean {
  if (filter === 'all') return true;
  if (filter === 'other') return type !== 'defaulters' && type !== 'absent_today';
  return type === filter;
}

export type MessageSegmentRow = Omit<Tables<'message_segment'>, 'segment_type' | 'definition'> & {
  segment_type: SegmentType;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- read field by field by the screen (min_dues_pkr, cutoff_time, class_level_id …)
  definition: Record<string, any>;
};

/** A row read from message_segment, with its kind and its definition in the shapes the screen uses. */
export function toSegmentRow(row: Tables<'message_segment'>): MessageSegmentRow {
  const definition =
    row.definition && typeof row.definition === 'object' && !Array.isArray(row.definition)
      ? row.definition
      : {};
  // The database's check keeps segment_type to the list above; a value outside it is read as the
  // catch-all kind rather than shown under a name the screen does not know.
  return {
    ...row,
    segment_type: isSegmentType(row.segment_type) ? row.segment_type : 'custom_filter',
    definition,
  };
}

/** How a segment's rule is described on its card. */
export function segmentRuleLabel(
  type: SegmentType,
  definition: Record<string, Json | undefined>,
): string {
  if (type === 'custom_filter' && definition.filter_type === 'circular_unread')
    return 'Parents who have not read a circular';
  if (type === 'class_level')
    return definition.class_level_id || definition.section_id
      ? 'One class or section'
      : 'Every enrolled student';
  if (type === 'bus_route') return 'One bus route';
  return 'Custom filter';
}
