import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AutoAssignPanel, DeleteHouseButton, HouseForm, MoveForm, PointsForm } from './house-forms';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { DatePicker } from '@/components/ui/date-picker';
import { AutoSubmit } from '@/components/ui/auto-submit';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Houses' };

type SearchParams = { from?: string; to?: string };
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export default async function HousesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
  const from = isoDate.test(sp.from ?? '') ? (sp.from as string) : `${today.slice(0, 4)}-01-01`;
  const to = isoDate.test(sp.to ?? '') ? (sp.to as string) : today;
  const supabase = await supabaseServer();
  const { data: campuses } = await frameCampuses();
  const campusId = (await pickActiveCampus(campuses))?.id;
  const { data: sessions } = await supabase.from('academic_session').select('id, is_current, campus_id').order('starts_on', { ascending: false });
  const sessionId = pickSessionForCampus(sessions, campusId)?.id;

  const [{ data: houses }, { data: setting }, { data: standings }, { count: unhousedCount }] = await Promise.all([
    supabase.from('house').select('id, name, colour_hex, motto').eq('campus_id', campusId ?? '').order('name'),
    campusId ? supabase.from('house_setting').select('capacity_balancing').eq('campus_id', campusId).maybeSingle() : Promise.resolve({ data: null }),
    campusId ? supabase.rpc('house_standings', { p_campus_id: campusId, p_from: from, p_to: to }) : Promise.resolve({ data: [] }),
    supabase.from('student').select('id', { count: 'exact', head: true }).eq('campus_id', campusId ?? '').is('house_id', null).eq('status', 'active'),
  ]);
  const rows = standings ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Houses</h1>
        <p className="text-sm text-muted-foreground">
          Students are allotted to houses with siblings kept together, then the least-populated house. Moves are date-effective: points stay with the house the student was in on the day they were earned.
        </p>
      </div>

      {campusId && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New house</CardTitle>
          </CardHeader>
          <CardContent>
            <HouseForm campusId={campusId} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Standings, {from} to {to}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-muted-foreground">From</span>
              <DatePicker name="from" defaultValue={from} className="w-44" />
            </label>
            <label className="space-y-1">
              <span className="block text-muted-foreground">To</span>
              <DatePicker name="to" defaultValue={to} className="w-44" />
            </label>
            <button type="submit" className="h-9 rounded-md border px-3">
              Show
            </button>
            <AutoSubmit />
          </form>
          <Table data-testid="house-table">
            <TableHeader>
              <TableRow>
                <TableHead>House</TableHead>
                <TableHead>Members</TableHead>
                <TableHead>Points</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(houses ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-2 text-muted-foreground">
                    No houses yet.
                  </TableCell>
                </TableRow>
              )}
              {(houses ?? []).map((h) => {
                const s = rows.find((r) => r.house_id === h.id);
                return (
                  <TableRow key={h.id} data-testid="house-row">
                    <TableCell>
                      <span className="mr-2 inline-block h-3 w-3 rounded-full align-middle" style={{ backgroundColor: h.colour_hex }} />
                      {h.name}
                      {h.motto && <span className="ml-2 text-xs text-muted-foreground">{h.motto}</span>}
                    </TableCell>
                    <TableCell data-testid="house-members">{s?.members ?? 0}</TableCell>
                    <TableCell data-testid="house-points">{s?.points ?? 0}</TableCell>
                    <TableCell className="text-right">
                      <DeleteHouseButton houseId={h.id} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {campusId && sessionId && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Auto-assign ({unhousedCount ?? 0} students without a house)</CardTitle>
          </CardHeader>
          <CardContent>
            <AutoAssignPanel campusId={campusId} sessionId={sessionId} balancing={setting?.capacity_balancing ?? true} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Move a student</CardTitle>
        </CardHeader>
        <CardContent>
          <MoveForm houses={(houses ?? []).map((h) => ({ id: h.id, name: h.name }))} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Record house points</CardTitle>
        </CardHeader>
        <CardContent>
          <PointsForm />
        </CardContent>
      </Card>
    </div>
  );
}
