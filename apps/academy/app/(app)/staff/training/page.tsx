import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { formatDatePk } from '@/lib/dates';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import Link from '@/components/app-link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ProgramForm } from './program-form';
import { frameActor, frameCampuses } from '@/lib/frame';
import { LatestOnly } from '@/components/ui/list-controls';

export const metadata = { title: 'Staff training' };

export const dynamic = 'force-dynamic';

const ROLES = ['super_admin', 'owner', 'principal', 'hr_manager'];

export default async function TrainingPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const actor = await frameActor();
  if (!actor || !ROLES.includes(actor.role)) notFound();
  const thisYear = new Date().getFullYear();
  const year = Math.min(Math.max(Number((await searchParams).year) || thisYear, 2000), thisYear + 1);

  const supabase = await supabaseServer();
  const { data: campuses } = await frameCampuses();
  const campus = await pickActiveCampus(campuses);
  if (!campus) return <EmptyState title="No campus selected" description="Choose a campus from the switcher at the top." />;

  const [{ data: cpd }, { data: programs }, { data: staff }] = await Promise.all([
    supabase.rpc('staff_cpd_hours', { p_campus_id: campus.id, p_year: year }),
    supabase.from('training_program').select('id, title, provider, held_on, hours, is_mandatory, training_attendance(staff_id)').eq('campus_id', campus.id).order('held_on', { ascending: false }).limit(50),
    supabase.from('staff').select('id, full_name').eq('campus_id', campus.id).eq('employment_status', 'active').order('full_name'),
  ]);

  return (
    <>
      <PageHeader title="Staff training" description="Record workshops and courses and who attended. Each person's training hours for the year add up automatically." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_24rem]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">Training hours in {year}</CardTitle>
                <span className="flex items-center gap-1">
                  <Button asChild variant="outline" size="sm" aria-label="Previous year">
                    <Link href={`/staff/training?year=${year - 1}`}>
                      <ChevronLeft className="h-4 w-4" />
                    </Link>
                  </Button>
                  {year < thisYear + 1 && (
                    <Button asChild variant="outline" size="sm" aria-label="Next year">
                      <Link href={`/staff/training?year=${year + 1}`}>
                        <ChevronRight className="h-4 w-4" />
                      </Link>
                    </Button>
                  )}
                </span>
              </div>
            </CardHeader>
            <CardContent>
              {(cpd ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No active staff on this campus.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff</TableHead>
                      <TableHead className="text-right">Hours</TableHead>
                      <TableHead className="text-right">Sessions</TableHead>
                      <TableHead>Required training</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(cpd ?? []).map((c) => (
                      <TableRow key={c.staff_id} data-testid="cpd-row">
                        <TableCell>{c.full_name}</TableCell>
                        <TableCell className="text-right">{Number(c.hours)}</TableCell>
                        <TableCell className="text-right">{c.programs}</TableCell>
                        <TableCell>{c.mandatory_missed > 0 ? <Badge variant="warning">Missed {c.mandatory_missed}</Badge> : <Badge variant="success">Up to date</Badge>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Sessions held</CardTitle>
            </CardHeader>
            <CardContent>
              {(programs ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">None recorded yet. Use the form to add the first one.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Session</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Hours</TableHead>
                      <TableHead className="text-right">Attended</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(programs ?? []).map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <span className="font-medium">{p.title}</span> {p.is_mandatory && <Badge variant="outline">Required</Badge>}
                          {p.provider && <span className="block text-xs text-muted-foreground">{p.provider}</span>}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{formatDatePk(p.held_on)}</TableCell>
                        <TableCell className="text-right tabular-nums">{Number(p.hours)}</TableCell>
                        <TableCell className="text-right tabular-nums">{(p.training_attendance ?? []).length}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <LatestOnly shown={(programs ?? []).length} limit={50} what="programmes" />
            </CardContent>
          </Card>
        </div>
        <ProgramForm campusId={campus.id} staff={(staff ?? []).map((s) => ({ id: s.id, name: s.full_name }))} />
      </div>
    </>
  );
}
