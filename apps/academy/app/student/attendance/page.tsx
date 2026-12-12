import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { LatestOnly } from '@/components/ui/list-controls';
import { Calendar, CheckCircle2, XCircle, Clock, AlertTriangle } from 'lucide-react';
import { getLang } from '@/lib/i18n/server';
import { t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.attendance');

// Each status's words come from the shared table (att.status.*), in the student's language.
const STATUS_CONFIG: Record<string, { badgeClass: string; icon: typeof CheckCircle2 }> = {
  present: {
    badgeClass: 'bg-success-muted text-success border-success/30',
    icon: CheckCircle2,
  },
  absent: {
    badgeClass: 'bg-destructive-muted text-destructive border-destructive/30',
    icon: XCircle,
  },
  late: {
    badgeClass: 'bg-warning-muted text-foreground border-warning/30',
    icon: Clock,
  },
  half_day: {
    badgeClass: 'bg-warning-muted text-foreground border-warning/30',
    icon: AlertTriangle,
  },
  excused: {
    badgeClass: 'bg-info-muted text-info border-info/30',
    icon: CheckCircle2,
  },
};

export default async function StudentAttendancePage() {
  const lang = await getLang();
  const supabase = await supabaseServer();

  // Query own attendance records (scoped by RLS attendance_day_student_self)
  const { data: records } = await supabase
    .from('attendance_day')
    .select('id, attendance_date, status, arrival_time, departure_time')
    .order('attendance_date', { ascending: false })
    .limit(60);

  const days = records ?? [];
  const presentCount = days.filter((d) => d.status === 'present' || d.status === 'excused').length;
  const totalCount = days.length;
  const attendanceRate = totalCount > 0 ? Math.round((presentCount / totalCount) * 100) : null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">{t(lang, 'student.att.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'student.att.intro')}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">{t(lang, 'student.att.rate')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{attendanceRate === null ? "—" : `${attendanceRate}%`}</div>
            <p className="text-xs text-muted-foreground mt-1">{t(lang, 'student.att.rateBasis', { count: String(totalCount) })}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">{t(lang, 'student.att.daysPresent')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-success">{presentCount}</div>
            <p className="text-xs text-muted-foreground mt-1">{t(lang, 'student.att.presentOrExcused')}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">{t(lang, 'student.att.daysAbsent')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-destructive">
              {days.filter((d) => d.status === 'absent').length}
            </div>
            <p className="text-xs text-muted-foreground mt-1">{t(lang, 'student.att.unexcused')}</p>
          </CardContent>
        </Card>
      </div>

      {days.length === 0 ? (
        <div className="rounded-lg border bg-card p-12 text-center text-muted-foreground">
          <Calendar className="mx-auto h-10 w-10 mb-3 opacity-40" />
          <p className="font-medium">{t(lang, 'student.att.none')}</p>
          <p className="text-xs mt-1">{t(lang, 'student.att.noneHint')}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t(lang, 'att.col.date')}</TableHead>
                <TableHead>{t(lang, 'att.col.status')}</TableHead>
                <TableHead>{t(lang, 'student.att.col.arrival')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.map((record) => {
                const cfg = STATUS_CONFIG[record.status] ?? STATUS_CONFIG.present!;
                const Icon = cfg.icon;
                return (
                  <TableRow key={record.id} className="last:border-b-0">
                    <TableCell className="font-medium">{record.attendance_date}</TableCell>
                    <TableCell>
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${cfg.badgeClass}`}>
                        <Icon className="h-3 w-3" />
                        {tCode(lang, 'att.status', record.status)}
                      </span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {record.arrival_time ? record.arrival_time.slice(0, 5) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <LatestOnly shown={days.length} limit={60} what="school days" label={t(lang, 'student.att.latestOnly', { count: '60' })} />
    </div>
  );
}
