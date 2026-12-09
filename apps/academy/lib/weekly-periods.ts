type Template = { id: string; shift: string; is_default: boolean; bell_period: { kind: string }[] };
type Rule = { shift: string; weekday: number | null; precedence: number; bell_template_id: string };

// The timing a day runs on, resolved the same way as resolve_bell_template(): the highest-precedence
// weekday rule, else the shift's default. Bell rules count Sunday as 0, school days as 7.
export function dayTemplateId(shift: string, day: number, templates: Template[], rules: Rule[]): string | undefined {
  const rule = rules.filter((r) => r.shift === shift && r.weekday === day % 7).sort((a, b) => b.precedence - a.precedence)[0];
  return rule?.bell_template_id ?? templates.find((t) => t.shift === shift && t.is_default)?.id;
}

// Teaching periods a class in this shift gets across the school week.
export function weeklyTeachingPeriods(shift: string, days: number[], templates: Template[], rules: Rule[]): number | null {
  const teaching = new Map(templates.map((t) => [t.id, t.bell_period.filter((p) => p.kind === 'TEACHING').length]));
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

// Elective periods a week per class: each elective group runs its subjects side by side, so it takes
// as many periods as its subject with the most, once (as auto-fill places them).
export function electivePeriodsByClass(
  mappings: { class_level_id: string; elective_bucket: number | null; weekly_periods: number }[],
): Record<string, number> {
  const groups = new Map<string, { classId: string; periods: number }>();
  for (const m of mappings) {
    if (m.elective_bucket === null) continue;
    const k = `${m.class_level_id}:${m.elective_bucket}`;
    groups.set(k, { classId: m.class_level_id, periods: Math.max(groups.get(k)?.periods ?? 0, m.weekly_periods) });
  }
  const out: Record<string, number> = {};
  for (const g of groups.values()) out[g.classId] = (out[g.classId] ?? 0) + g.periods;
  return out;
}
