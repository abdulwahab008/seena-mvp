import { SCHOOL_WEEKDAYS } from '@/lib/timetable-export/layout';

type Template = { id: string; shift: string; is_default: boolean; bell_period: { kind: string }[] };
type Rule = { shift: string; weekday: number | null; precedence: number; bell_template_id: string };

// Teaching periods a class in this shift gets across the school week, resolved the same way as
// resolve_bell_template(): the highest-precedence weekday rule, else the shift's default timing.
export function weeklyTeachingPeriods(shift: string, templates: Template[], rules: Rule[]): number | null {
  const teaching = new Map(templates.map((t) => [t.id, t.bell_period.filter((p) => p.kind === 'TEACHING').length]));
  const fallback = templates.find((t) => t.shift === shift && t.is_default)?.id;
  let total = 0;
  let known = false;
  for (const day of SCHOOL_WEEKDAYS) {
    const rule = rules.filter((r) => r.shift === shift && r.weekday === day).sort((a, b) => b.precedence - a.precedence)[0];
    const id = rule?.bell_template_id ?? fallback;
    if (!id) continue;
    known = true;
    total += teaching.get(id) ?? 0;
  }
  return known ? total : null;
}

// Splits `total` periods across subjects in proportion to their weights; the rounding leftovers go
// to the largest remainders so the parts always add up to `total`.
export function spreadPeriods(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (w * total) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left-- <= 0) break;
    parts[i]! += 1;
  }
  return parts;
}
