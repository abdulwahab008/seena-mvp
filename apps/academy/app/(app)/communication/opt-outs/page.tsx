import { fetchOptOutDashboardData } from './actions';
import { showTestTools } from '@/lib/test-tools';
import type { ComponentProps } from 'react';
import { OptOutDesk } from './opt-out-desk';

type DeskProps = ComponentProps<typeof OptOutDesk>;

export const metadata = {
  title: 'Opt-Outs & Suppression',
};

export default async function CommunicationOptOutPage() {
  const data = await fetchOptOutDashboardData();

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <OptOutDesk
        testTools={showTestTools()}
        optOuts={data.optOuts}
        inbounds={data.inbounds as DeskProps['inbounds']}
        audits={data.audits}
        inboundTotal={data.inboundTotal}
        auditTotal={data.auditTotal}
        role={data.role}
      />
    </div>
  );
}
