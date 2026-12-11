import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { MergeForm } from './merge-form';

export const metadata = { title: 'Merge duplicate students' };

type Candidate = { gr: string; name: string; father: string | null; dob: string };

// Same name, father's name and date of birth is almost always one child entered twice.
// Paired in the database; the record with the lowest GR number of each group is offered as the one to keep.
async function likelyDuplicates(): Promise<[Candidate, Candidate][]> {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('likely_duplicate_students', { p_limit: 50 });
  return (data ?? []).map((r) => [
    { gr: r.keep_gr, name: r.keep_name, father: r.keep_father, dob: r.keep_dob },
    { gr: r.dup_gr, name: r.dup_name, father: r.dup_father, dob: r.dup_dob },
  ]);
}

export default async function MergeStudentsPage({ searchParams }: { searchParams: Promise<{ keep?: string; remove?: string }> }) {
  const [{ keep, remove }, pairs] = await Promise.all([searchParams, likelyDuplicates()]);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Merge duplicate students</h1>
        <p className="text-sm text-muted-foreground">
          When the same child was entered twice, move everything from the duplicate onto the record you keep: guardians, fees, attendance, results and the rest. Check the preview first. The duplicate goes to the recycle bin. If both records have something that can exist only once, such as an enrolment in the same session, nothing moves until you remove one.
        </p>
      </div>
      <MergeForm key={`${keep ?? ''}:${remove ?? ''}`} initialKeep={keep ?? ''} initialRemove={remove ?? ''} />
      {pairs.length > 0 && (
        <section className="space-y-2" data-testid="likely-duplicates">
          <h2 className="font-medium">Likely duplicates</h2>
          <p className="text-sm text-muted-foreground">Same name, father&apos;s name and date of birth. Choose one to fill the form, then preview.</p>
          <ul className="divide-y rounded-md border text-sm">
            {pairs.map(([a, b]) => (
              <li key={`${a.gr}:${b.gr}`} className="flex items-center justify-between gap-3 px-3 py-2">
                <span>
                  {a.name} · {a.father ?? 'no father name'} · GR {a.gr} and {b.gr}
                </span>
                <Link href={`?keep=${encodeURIComponent(a.gr)}&remove=${encodeURIComponent(b.gr)}`} className="shrink-0 underline">
                  Use these
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
