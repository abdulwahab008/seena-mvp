type Template = { id: string; shift: string; is_default: boolean; bell_period: { kind: string; period_no: number | null }[] };
type Rule = { shift: string; weekday: number | null; precedence: number; bell_template_id: string };

// The timing a day runs on, resolved the same way as resolve_bell_template(): the highest-precedence
// weekday rule, else the shift's default. Bell rules count Sunday as 0, school days as 7.
export function dayTemplateId(shift: string, day: number, templates: Template[], rules: Rule[]): string | undefined {
  const rule = rules.filter((r) => r.shift === shift && r.weekday === day % 7).sort((a, b) => b.precedence - a.precedence)[0];
  return rule?.bell_template_id ?? templates.find((t) => t.shift === shift && t.is_default)?.id;
}

// Teaching periods a class in this shift gets across the school week, stopping at its last period if it goes home early.
export function weeklyTeachingPeriods(shift: string, days: number[], templates: Template[], rules: Rule[], lastPeriod: number | null = null): number | null {
  const teaching = new Map(
    templates.map((t) => [t.id, t.bell_period.filter((p) => p.kind === 'TEACHING' && (lastPeriod === null || (p.period_no ?? 0) <= lastPeriod)).length]),
  );
  let total = 0;
  let known = false;
  for (const day of days) {
    const id = dayTemplateId(shift, day, templates, rules);
    if (!id) continue;
    known = true;
    total += teaching.get(id) ?? 0;
  }
  return known ? total : null;
}

// Periods a week a list of subjects takes: every required subject, plus each elective group once by
// its subject with the most periods, since a group's subjects run side by side (as auto-fill places them).
export function weekPeriods(items: { weeklyPeriods: number; electiveBucket: number | null }[]): number {
  const groups = new Map<number, number>();
  let total = 0;
  for (const i of items) {
    if (i.electiveBucket === null) total += i.weeklyPeriods;
    else groups.set(i.electiveBucket, Math.max(groups.get(i.electiveBucket) ?? 0, i.weeklyPeriods));
  }
  for (const n of groups.values()) total += n;
  return total;
}
