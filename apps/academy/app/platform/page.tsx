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

export default async function PlatformPage({ searchParams }: { searchParams: Promise<{ request?: string; page?: string; schoolsPage?: string; school?: string }> }) {
  const sp = await searchParams;
  const requestId = sp.request;
  const supabase = await supabaseServer();
  const columns = 'id, school_name, contact_name, phone, email, city, students, message, status, created_at';
  const query = sp.school?.trim().slice(0, 100);
  const [{ rows: schools, window: schoolWindow, error }, { rows: requests, window }, { data: asked }] = await Promise.all([
    readPage((from, to) => {
      const list = supabase.rpc('platform_list_tenants', undefined, { count: 'exact' })
        .order('created_at', { ascending: false }).order('id');
      if (query) list.ilike('name', `%${query}%`);
      return list.range(from, to);
    }, sp.schoolsPage, 20),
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
      <Pager window={window} what="open join requests" hrefFor={(p) => listHref('/platform', { ...sp }, { page: p > 1 ? String(p) : undefined })} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-3">
          <form action="/platform" className="flex items-center gap-2">
            <input type="search" name="school" aria-label="School name" defaultValue={query} maxLength={100} placeholder="Search by school name" className="min-w-0 flex-1" />
            <button type="submit" className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground">Search</button>
            {query && <a href="/platform" className="text-sm underline">Clear</a>}
          </form>
        {error ? (
          <Alert variant="destructive" title="Could not load schools">
            Reload the page. If it keeps failing, check the database logs.
          </Alert>
        ) : (
          query && !schools.length ? <p>No schools match this name.</p> : <SchoolList schools={schools} />
        )}
          <Pager window={schoolWindow} what="schools" hrefFor={(p) => listHref('/platform', { ...sp }, { schoolsPage: p > 1 ? String(p) : undefined })} />
        </div>
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>New school</CardTitle>
          </CardHeader>
          <CardContent>
            <NewSchoolForm key={requestId ?? 'new'} prefill={prefill} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
