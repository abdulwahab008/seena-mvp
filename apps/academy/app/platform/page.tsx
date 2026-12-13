import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { NewSchoolForm } from './new-school-form';
import { SchoolList } from './school-list';
import { RegistrationRequests } from './registration-requests';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Schools' };

export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ request?: string; page?: string }> }) {
  const sp = await searchParams;
  const requestId = sp.request;
  const supabase = await supabaseServer();
  const columns = 'id, school_name, contact_name, phone, email, city, students, message, status, created_at';
  const [{ data: schools, error }, { rows: requests, window }, { data: asked }] = await Promise.all([
    supabase.rpc('platform_list_tenants'),
    readPage(
      (from, to) =>
        supabase
          .from('school_registration_request')
          .select(columns, { count: 'exact' })
          .in('status', ['new', 'contacted'])
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      sp.page,
    ),
    // The request being set up may be on another page of the list.
    requestId ? supabase.from('school_registration_request').select(columns).eq('id', requestId).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  // "Set up this school" on a join request fills the New school form from it.
  const fromRequest = asked;
  const prefill = fromRequest
    ? {
        requestId: fromRequest.id,
        slug: fromRequest.school_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50),
        legalName: fromRequest.school_name,
        ownerEmail: fromRequest.email ?? '',
      }
    : undefined;

  return (
    <>
      <PageHeader title="Schools" description="Every school on Classora. Create a school, resend its owner's invitation, or suspend it." />
      {requests.length > 0 && (
        <section className="mb-6 space-y-3">
          <h2 className="text-lg font-semibold">Join requests</h2>
          <RegistrationRequests requests={requests} />
        </section>
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        {error ? (
          <Alert variant="destructive" title="Could not load schools">
            Reload the page. If it keeps failing, check the database logs.
          </Alert>
        ) : (
          <SchoolList schools={schools ?? []} />
        )}
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>New school</CardTitle>
          </CardHeader>
          <CardContent>
            <NewSchoolForm key={requestId ?? 'new'} prefill={prefill} />
          </CardContent>
        </Card>
      </div>
      <Pager window={window} what="open join requests" hrefFor={(p) => listHref('/platform', { page: sp.page }, { page: p > 1 ? String(p) : undefined })} />
    </>
  );
}
