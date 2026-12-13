import { FeatureGate } from '@/components/feature-gate';
import { ModuleGate } from '@/components/module-gate';

// Closed to roles outside this area's list (lib/auth/module-access.ts), and to everyone while the
// school's Expenses module is switched off (lib/module-switches.ts).
export default function ExpensesLayout({ children }: { children: React.ReactNode }) {
  return (
    <ModuleGate module="/expenses">
      <FeatureGate area="/expenses">{children}</FeatureGate>
    </ModuleGate>
  );
}
