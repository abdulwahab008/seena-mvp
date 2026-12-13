import { fetchDeliveryDashboardData } from './actions';
import { showTestTools } from '@/lib/test-tools';
import type { ComponentProps } from 'react';
import { ReceiptsDesk } from './receipts-desk';

// A database view reports every column as possibly empty; the desk declares the shape it shows.
type DeskProps = ComponentProps<typeof ReceiptsDesk>;

export const metadata = {
  title: 'Delivery Receipts',
};

export default async function DeliveryReceiptsPage() {
  const data = await fetchDeliveryDashboardData();

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <ReceiptsDesk
        testTools={showTestTools()}
        stats={data.stats as unknown as DeskProps['stats']}
        receipts={data.receipts}
        deadLetters={data.deadLetters}
        receiptTotal={data.receiptTotal}
        deadLetterTotal={data.deadLetterTotal}
        role={data.role}
      />
    </div>
  );
}
