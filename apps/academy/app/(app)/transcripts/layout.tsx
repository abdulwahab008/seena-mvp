import { FeatureGate } from '@/components/feature-gate';

// Closed while the school's Transcripts module is switched off: see lib/module-switches.ts.
export default function TranscriptsLayout({ children }: { children: React.ReactNode }) {
  return <FeatureGate area="/transcripts">{children}</FeatureGate>;
}
