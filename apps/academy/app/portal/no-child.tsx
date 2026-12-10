import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';

export function NoChild({ testId }: { testId?: string }) {
  return (
    <div className="space-y-3 rounded-lg border border-dashed p-6 text-center text-sm" data-testid={testId}>
      <p className="font-medium">No child is linked to this account yet.</p>
      <p className="text-muted-foreground">Link your child with their GR number, or ask the school office to add you as their parent.</p>
      <Button asChild size="sm">
        <Link href="/portal/link-child">Link my child</Link>
      </Button>
    </div>
  );
}
