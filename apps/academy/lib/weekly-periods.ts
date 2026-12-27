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

// Rescales a class's periods so they add up to `target`, keeping each subject's share of the week.
// Each required subject and each elective group is one share; every share keeps at least 1 period and
// at most 12. Rounding goes to the largest remainders. Null when it can't fit (more shares than periods).
export function fitToWeek(items: { weeklyPeriods: number; electiveBucket: number | null }[], target: number): number[] | null {
  const units = new Map<string, number>();
  items.forEach((i, idx) => {
    if (i.weeklyPeriods <= 0) return;
    const k = i.electiveBucket === null ? `r${idx}` : `g${i.electiveBucket}`;
    units.set(k, Math.max(units.get(k) ?? 0, i.weeklyPeriods));
  });
  const keys = [...units.keys()];
  const current = keys.reduce((a, k) => a + units.get(k)!, 0);
  if (!current || target < keys.length || target > keys.length * 12) return null;

  const quota = new Map(keys.map((k) => [k, (units.get(k)! * target) / current]));
  const next = new Map(keys.map((k) => [k, Math.min(12, Math.max(1, Math.floor(quota.get(k)!)))]));
  const frac = (k: string) => quota.get(k)! - next.get(k)!;
  let sum = keys.reduce((a, k) => a + next.get(k)!, 0);
  while (sum < target) {
    const k = keys.filter((x) => next.get(x)! < 12).sort((a, b) => frac(b) - frac(a))[0]!;
    next.set(k, next.get(k)! + 1);
    sum++;
  }
  while (sum > target) {
    const k = keys.filter((x) => next.get(x)! > 1).sort((a, b) => frac(a) - frac(b))[0]!;
    next.set(k, next.get(k)! - 1);
    sum--;
  }

  return items.map((i, idx) => {
    if (i.weeklyPeriods <= 0) return 0;
    if (i.electiveBucket === null) return next.get(`r${idx}`)!;
    const k = `g${i.electiveBucket}`;
    const ratio = next.get(k)! / units.get(k)!;
    return i.weeklyPeriods === units.get(k) ? next.get(k)! : Math.max(1, Math.min(next.get(k)!, Math.round(i.weeklyPeriods * ratio)));
  });
}
