import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { currentRole} from '@/lib/transport/rpc';
import { KeyForm } from './key-form';
import { LatestOnly } from '@/components/ui/list-controls';

export const metadata = { title: 'Live bus tracking' };

export const dynamic = 'force-dynamic';

type Position = { vehicle_id: string; lat: number; lng: number; speed_kmh: number | null; pinged_at: string; updated_at: string; vehicle: { reg_no: string } | { reg_no: string }[] | null };
type Daily = { vehicle_id: string; day: string; distance_km: number; ping_count: number; max_speed_kmh: number | null; vehicle: { reg_no: string } | { reg_no: string }[] | null };
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export default async function LiveTrackingPage() {
  const supabase = await supabaseServer();
  const role = await currentRole(supabase);
  const [{ data: features }, { data: positions }, { data: daily }] = await Promise.all([
    supabase.rpc('resolved_features'),
    supabase.from('transport_vehicle_position_latest').select('vehicle_id, lat, lng, speed_kmh, pinged_at, updated_at, vehicle:vehicle_id(reg_no)').order('pinged_at', { ascending: false }),
    supabase.from('transport_trip_distance_daily').select('vehicle_id, day, distance_km, ping_count, max_speed_kmh, vehicle:vehicle_id(reg_no)').order('day', { ascending: false }).limit(30),
  ]);
  const enabled = (features as Record<string, boolean> | null)?.transport_gps === true;
  const now = Date.now();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Live bus tracking</h1>
        <p className="text-sm text-muted-foreground">
          Where each school bus is, from the GPS trackers fitted to them. Parents see only the bus on their child&apos;s route.
        </p>
        <p className="mt-2 text-sm" data-testid="gps-flag">
          Status: <Badge variant={enabled ? 'success' : 'outline'}>{enabled ? 'on' : 'off'}</Badge>
          {!enabled && <span className="ms-2 text-muted-foreground">Live tracking is not switched on for your school. Ask Classora support to turn it on.</span>}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Latest position of each vehicle</CardTitle>
        </CardHeader>
        <CardContent>
          <Table data-testid="position-list">
            <TableHeader>
              <TableRow>
                <TableHead>Vehicle</TableHead>
                <TableHead>Last fix</TableHead>
                <TableHead>Speed</TableHead>
                <TableHead>Map</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {((positions ?? []) as Position[]).map((p) => {
                const age = Math.max(0, Math.round((now - Date.parse(p.pinged_at)) / 1000));
                return (
                  <TableRow key={p.vehicle_id} data-testid="position-row">
                    <TableCell>{one(p.vehicle)?.reg_no}</TableCell>
                    <TableCell>{age < 90 ? `${age}s ago` : `${Math.round(age / 60)} min ago`}</TableCell>
                    <TableCell>{p.speed_kmh ?? '-'} km/h</TableCell>
                    <TableCell>
                      <a className="underline" href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=16/${p.lat}/${p.lng}`} target="_blank" rel="noreferrer">
                        {Number(p.lat).toFixed(4)}, {Number(p.lng).toFixed(4)}
                      </a>
                    </TableCell>
                  </TableRow>
                );
              })}
              {(positions ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-2 text-muted-foreground">
                    No pings received yet.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Daily distance (kept after raw pings expire at 30 days)</CardTitle>
        </CardHeader>
        <CardContent>
          <Table data-testid="distance-list">
            <TableHeader>
              <TableRow>
                <TableHead>Day (UTC)</TableHead>
                <TableHead>Vehicle</TableHead>
                <TableHead>Distance</TableHead>
                <TableHead>Pings</TableHead>
                <TableHead>Top speed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {((daily ?? []) as Daily[]).map((d) => (
                <TableRow key={`${d.vehicle_id}-${d.day}`}>
                  <TableCell>{d.day}</TableCell>
                  <TableCell>{one(d.vehicle)?.reg_no}</TableCell>
                  <TableCell>{d.distance_km} km</TableCell>
                  <TableCell>{d.ping_count}</TableCell>
                  <TableCell>{d.max_speed_kmh ?? '-'} km/h</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <LatestOnly shown={(daily ?? []).length} limit={30} what="daily totals" className="mt-2" />
        </CardContent>
      </Card>

      {['owner', 'super_admin', 'transport_manager', 'principal'].includes(role) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Device keys</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">Create a key for each tracker and give it to whoever installs the trackers.</p>
            <details className="text-muted-foreground">
              <summary className="cursor-pointer">Technical details for your tracker supplier</summary>
              <p className="mt-2">
                Trackers or the vendor&apos;s cloud post batches of up to 100 pings to <code>/api/webhooks/transport/gps</code> with the key below in the <code>x-device-key</code> header. The key is the only way in, and it names your school. Pings may arrive out of order; repeats are ignored.
              </p>
            </details>
            <KeyForm />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
