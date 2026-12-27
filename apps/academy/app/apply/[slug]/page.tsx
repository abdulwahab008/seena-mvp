import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { supabaseServer } from '@/lib/supabase/server';
import { PublicEnquiryForm } from './public-enquiry-form';

export const metadata = { title: 'Apply for admission' };

type ClassLevelOption = { code: string; name_en: string; name_ur: string | null };

export default async function PublicApplyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_public_school_info', { p_tenant_slug: slug });

  if (error || !data) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-sm" data-testid="school-not-found">
          <CardHeader>
            <h1 className="text-lg font-semibold leading-none tracking-tight">School not found</h1>
            <CardDescription>This admissions link is not valid. Please check the URL your school gave you.</CardDescription>
          </CardHeader>
        </Card>
      </main>
    );
  }

  const info = data as { tenant_name: string; class_levels: ClassLevelOption[] };

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-lg" data-testid="public-apply-card">
        <CardHeader>
          <h1 className="text-lg font-semibold leading-none tracking-tight">Apply to {info.tenant_name}</h1>
          <CardDescription>Tell us about your child and we&apos;ll be in touch.</CardDescription>
        </CardHeader>
        <CardContent>
          <PublicEnquiryForm slug={slug} classLevels={info.class_levels} />
        </CardContent>
      </Card>
    </main>
  );
}
