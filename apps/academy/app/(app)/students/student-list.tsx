import Link from '@/components/app-link';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SortableHead } from '@/components/ui/list-controls';
import type { Sort } from '@/lib/list-controls';

export type StudentSort = Sort<'gr' | 'name' | 'father'>;

export type StudentRow = {
  id: string;
  name_en: string;
  father_name_en: string | null;
  gr_number: string;
  status: string;
  className: string;
  phone: string | null;
  category: string | null;
};

function localPhone(e164: string) {
  return e164.startsWith('+92') ? `0${e164.slice(3)}` : e164;
}

export function StudentList({
  students,
  offset,
  filtered = true,
  sort,
  sortHref,
}: {
  students: StudentRow[];
  offset: number;
  filtered?: boolean;
  /** Leave both out for a list that is not sortable (a fixed selection, a print view). */
  sort?: StudentSort;
  sortHref?: (order: string) => string;
}) {
  if (students.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {filtered ? 'No students match. Try other filters or click Clear.' : 'No students yet. Admit your first student with the form above, or bring your register in with Students → Import.'}
      </p>
    );
  }

  return (
    <Table className="student-roster">
      <TableHeader>
        <TableRow>
          <TableHead className="w-10">#</TableHead>
          {sort && sortHref ? <SortableHead label="Name" column="name" sort={sort} href={sortHref} /> : <TableHead>Name</TableHead>}
          {sort && sortHref ? <SortableHead label="Father name" column="father" sort={sort} href={sortHref} /> : <TableHead>Father name</TableHead>}
          <TableHead>WhatsApp</TableHead>
          <TableHead>Class</TableHead>
          <TableHead>Category</TableHead>
          {sort && sortHref ? <SortableHead label="GR no." column="gr" sort={sort} href={sortHref} /> : <TableHead>GR no.</TableHead>}
          <TableHead className="print:hidden">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {students.map((s, i) => (
          <TableRow key={s.id} data-testid={`student-row-${s.gr_number}`}>
            <TableCell className="tabular text-muted-foreground">{offset + i + 1}</TableCell>
            <TableCell>
              <Link href={`/students/${s.id}`} className="flex items-center gap-2 font-medium hover:underline">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                  {s.name_en.slice(0, 1).toUpperCase()}
                </span>
                {s.name_en}
              </Link>
              <div className="ms-9 mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground md:hidden print:hidden">
                <span>{s.className}</span><span>GR {s.gr_number}</span>
                {s.category && <span>{s.category}</span>}
                {s.father_name_en && <span>Father {s.father_name_en}</span>}
                {s.phone && (
                  <a className="py-1 text-primary underline" href={`https://wa.me/${s.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">
                    WhatsApp {localPhone(s.phone)}
                  </a>
                )}
              </div>
              {s.status !== 'active' && <span className="ms-9 text-xs text-muted-foreground">{s.status}</span>}
            </TableCell>
            <TableCell>{s.father_name_en ?? ''}</TableCell>
            <TableCell className="tabular">
              {s.phone && (
                <a href={`https://wa.me/${s.phone.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" className="hover:underline">
                  {localPhone(s.phone)}
                </a>
              )}
            </TableCell>
            <TableCell>{s.className}</TableCell>
            <TableCell>{s.category && <Badge variant="outline">{s.category}</Badge>}</TableCell>
            <TableCell className="tabular font-mono">{s.gr_number}</TableCell>
            <TableCell className="print:hidden">
              <Link href={`/students/${s.id}`} className="inline-flex min-h-11 items-center rounded-md px-3 font-medium text-primary hover:underline max-md:bg-primary-muted">
                Open
              </Link>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
