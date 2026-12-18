import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { ArrowRight, CircleHelp } from 'lucide-react';
import { Foldaway } from '@/components/ui/foldaway';
import { PageHeader } from '@/components/ui/page-header';
import { myMenuSections } from '@/lib/my-menu';
import { menuFrontPage } from '@/lib/short-menu';

export const metadata = { title: 'Menu' };

/** The front page of one short-menu entry: its everyday jobs as buttons, then every page it holds. */
export default async function MenuFrontPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sections = await myMenuSections();
  const page = sections && menuFrontPage(id, sections);
  if (!page) notFound();

  return (
    <div className="space-y-8">
      <PageHeader title={page.label} description={page.about} className="mb-0" />

      <Foldaway title={<span className="inline-flex items-center gap-2"><CircleHelp className="h-4 w-4 text-primary" aria-hidden />How this works</span>} data-testid="menu-help">
        <ol className="list-decimal space-y-1.5 ps-5 text-sm text-muted-foreground">
          {page.help.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </Foldaway>

      {page.tasks.length > 0 && (
        <section aria-labelledby="menu-tasks" className="space-y-3">
          <h2 id="menu-tasks" className="text-sm font-semibold text-muted-foreground">
            What do you want to do?
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="menu-tasks">
            {page.tasks.map((t) => (
              <li key={t.href}>
                <Link
                  href={t.href}
                  className="flex h-full items-center justify-between gap-3 rounded-lg border bg-card px-4 py-4 text-sm font-medium shadow-sm transition-colors hover:border-primary hover:bg-primary/5"
                >
                  {t.label}
                  <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {page.sections.map((section) => (
        <section key={section.id} aria-labelledby={`menu-${section.id}`} className="space-y-3" data-testid={`menu-section-${section.id}`}>
          <h2 id={`menu-${section.id}`} className="text-sm font-semibold text-muted-foreground">
            {page.sections.length > 1 ? section.label : 'Everything here'}
          </h2>
          <ul className="grid gap-x-6 gap-y-1 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3">
            {section.items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="block rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
