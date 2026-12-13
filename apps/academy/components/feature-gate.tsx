import { ModuleOff } from '@/components/screens/status-screens';
import { isFeatureEnabled } from '@/lib/features';
import { schoolFeatureState } from '@/lib/features-server';
import { SWITCHED_AREAS } from '@/lib/module-switches';

/**
 * Wraps an area that belongs to a module a school's plan can switch off (lib/module-switches.ts).
 * With the module off the "switched off" screen is shown and the page is never rendered, so none
 * of its reads are made. `portal` words the screen for a parent or a student, who cannot change
 * the plan and should not be told to ask support.
 */
export async function FeatureGate({ area, portal, children }: { area: keyof typeof SWITCHED_AREAS & string; portal?: 'parent' | 'student'; children: React.ReactNode }) {
  const entry = SWITCHED_AREAS[area]!;
  const { features, known } = await schoolFeatureState();
  if (!known || isFeatureEnabled(features, entry.feature)) return <>{children}</>;
  if (portal === 'parent') {
    return (
      <ModuleOff
        module={entry.name}
        message="The school is not using this part of the portal at the moment. If you were expecting to find something here, please ask the school office."
        secondary="اسکول فی الحال پورٹل کا یہ حصہ استعمال نہیں کر رہا۔ اگر آپ کو یہاں کچھ ملنے کی توقع تھی تو اسکول کے دفتر سے رابطہ کریں۔"
        homeHref="/portal/home"
        homeLabel="Back to the portal"
      />
    );
  }
  if (portal === 'student') {
    return (
      <ModuleOff
        module={entry.name}
        message="Your school is not using this part of the portal at the moment. If you were expecting to find something here, ask your class teacher."
        secondary="آپ کا اسکول فی الحال پورٹل کا یہ حصہ استعمال نہیں کر رہا۔ اگر آپ کو یہاں کچھ ملنے کی توقع تھی تو اپنے کلاس ٹیچر سے پوچھیں۔"
        homeHref="/student"
        homeLabel="Back to my timetable"
      />
    );
  }
  return <ModuleOff module={entry.name} />;
}
