type Template = { id: string; shift: string; is_default: boolean; bell_period: { kind: string }[] };
type Rule = { shift: string; weekday: number | null; precedence: number; bell_template_id: string };

// Teaching periods a class in this shift gets across the school week, resolved the same way as
// resolve_bell_template(): the highest-precedence weekday rule, else the shift's default timing.
export function weeklyTeachingPeriods(shift: string, days: number[], templates: Template[], rules: Rule[]): number | null {
  const teaching = new Map(templates.map((t) => [t.id, t.bell_period.filter((p) => p.kind === 'TEACHING').length]));
  const fallback = templates.find((t) => t.shift === shift && t.is_default)?.id;
  let total = 0;
  let known = false;
  for (const day of days) {
    // Bell rules count Sunday as 0, school days as 7.
    const rule = rules.filter((r) => r.shift === shift && r.weekday === day % 7).sort((a, b) => b.precedence - a.precedence)[0];
    const id = rule?.bell_template_id ?? fallback;
    if (!id) continue;
    known = true;
    total += teaching.get(id) ?? 0;
  }
  return known ? total : null;
}
