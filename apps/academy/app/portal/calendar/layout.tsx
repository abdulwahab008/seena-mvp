import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Messages module is switched off: see lib/module-switches.ts.
export default function PortalCalendarLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/portal/calendar" portal="parent">{children}</FeatureGate>;
}
