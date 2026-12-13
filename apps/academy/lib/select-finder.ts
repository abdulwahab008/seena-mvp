/** One entry of a dropdown, as the finder reads it. */
export type FinderOption = { value: string; label: string; disabled?: boolean };

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * The entries of a dropdown that match what was typed.
 *
 * Every word typed must appear somewhere in the entry, in any order and anywhere in a word, so
 * "khan 9a", "ahm" and a GR number all work. Entries that start with what was typed come first,
 * then those where a word starts with it, then the rest; within each group the list's own order
 * is kept. The placeholder ("Choose…", empty value) and disabled entries never match.
 */
export function findOptions<T extends FinderOption>(options: readonly T[], typed: string): T[] {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const first = words[0]!;
  const ranked: { option: T; rank: number; at: number }[] = [];
  options.forEach((option, at) => {
    if (option.value === '' || option.disabled) return;
    const label = fold(option.label);
    if (!words.every((w) => label.includes(w))) return;
    const rank = label.startsWith(first) ? 0 : new RegExp(`(^|[^\\p{L}\\p{N}])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(label) ? 1 : 2;
    ranked.push({ option, rank, at });
  });
  return ranked.sort((a, b) => a.rank - b.rank || a.at - b.at).map((r) => r.option);
}
