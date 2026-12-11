'use client';

import { useState, useMemo, useTransition } from 'react';
import Link from '@/components/app-link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SubjectModal, type SubjectItem } from './subject-modal';
import { toggleSubjectActive } from './actions';
import { Plus, Search, Edit2, Power } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';

const TYPE_LABELS: Record<string, string> = { CORE: 'Core', ELECTIVE: 'Elective', ADDITIONAL: 'Additional', NON_EXAMINABLE: 'Non-examinable' };

export function SubjectCatalog({
  subjects,
  canManage,
}: {
  subjects: SubjectItem[];
  canManage: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<SubjectItem | null>(null);

  // Filtered subject list
  const filtered = useMemo(() => {
    return subjects.filter((s) => {
      const matchesSearch =
        s.code.toLowerCase().includes(search.toLowerCase()) ||
        s.name_en.toLowerCase().includes(search.toLowerCase());
      const matchesType = typeFilter === 'ALL' || s.subject_type === typeFilter;
      return matchesSearch && matchesType;
    });
  }, [subjects, search, typeFilter]);


  const handleToggleActive = (subject: SubjectItem) => {
    startTransition(async () => {
      const res = await toggleSubjectActive(subject.id, !subject.is_active);
      if (res.error) {
        toast.error(res.error);
      } else {
        toast.success(
          subject.is_active
            ? `Subject "${subject.name_en}" deactivated.`
            : `Subject "${subject.name_en}" activated.`
        );
      }
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subjects"
        description={
          <>
            Add each subject once for the whole school, for example Mathematics. Which classes study it, and how many periods a week,
            is set in{' '}
            <Link href="/academic-setup/curriculum" className="font-medium text-foreground underline">
              Subjects &amp; Periods
            </Link>
            .
          </>
        }
        actions={
          canManage ? (
            <Button
              onClick={() => {
                setEditingSubject(null);
                setModalOpen(true);
              }}
              className="gap-2"
            >
              <Plus className="w-4 h-4" />
              Add Subject
            </Button>
          ) : null
        }
      />

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Search subjects"
            placeholder="Search subjects"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
          {[
            { id: 'ALL', label: 'All' },
            { id: 'CORE', label: 'Core' },
            { id: 'ELECTIVE', label: 'Elective' },
            { id: 'ADDITIONAL', label: 'Additional' },
            { id: 'NON_EXAMINABLE', label: 'Non-Examinable' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setTypeFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                typeFilter === tab.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted/50 hover:bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Subjects Table */}
      <div className="rounded-lg border bg-card overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs font-medium text-muted-foreground">
              <th scope="col" className="py-3 px-4">Subject</th>
              <th scope="col" className="py-3 px-4">Code</th>
              <th scope="col" className="py-3 px-4">Type</th>
              <th scope="col" className="py-3 px-4">In exams</th>
              {canManage && <th scope="col" className="py-3 px-4 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {filtered.map((s) => (
              <tr
                key={s.id}
                data-testid={`subject-row-${s.code}`}
                className="hover:bg-muted/20 transition-colors"
              >
                <td className="py-3 px-4 font-medium text-foreground">
                  {s.name_en}
                  {!s.is_active && <span className="ml-2 text-xs font-normal text-muted-foreground">(not in use)</span>}
                </td>
                <td className="py-3 px-4 font-mono text-xs text-muted-foreground">{s.code}</td>

                <td className="py-3 px-4 text-muted-foreground">{TYPE_LABELS[s.subject_type] ?? s.subject_type}</td>

                <td className="py-3 px-4 text-muted-foreground">
                  {s.is_examinable ? `Yes, out of ${s.default_max_marks ?? 100}` : 'No'}
                </td>

                {/* Actions */}
                {canManage && (
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => {
                          setEditingSubject(s);
                          setModalOpen(true);
                        }}
                        className="h-8 px-2.5 text-xs gap-1"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => handleToggleActive(s)}
                        className={`h-8 px-2.5 text-xs gap-1 ${
                          s.is_active
                            ? 'text-destructive hover:text-destructive hover:bg-destructive/10'
                            : 'text-emerald-600 hover:text-emerald-600 hover:bg-emerald-50'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        {s.is_active ? 'Stop using' : 'Use again'}
                      </Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}

            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={canManage ? 5 : 4}
                  className="py-10 text-center text-muted-foreground text-sm"
                >
                  {subjects.length === 0 ? (
                    <>
                      No subjects yet. Use Add Subject, or add the common ones in one click on{' '}
                      <Link href="/academic-setup/curriculum" className="font-medium text-foreground underline">
                        Subjects &amp; Periods
                      </Link>
                      .
                    </>
                  ) : (
                    'No subjects match your search.'
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* In-app Modal */}
      <SubjectModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingSubject(null);
        }}
        subject={editingSubject}
      />
    </div>
  );
}
