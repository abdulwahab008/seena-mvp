import { fetchDeliveryDashboardData } from './actions';
import { showTestTools } from '@/lib/test-tools';
import { ReceiptsDesk } from './receipts-desk';

export const metadata = {
  title: 'Delivery Receipts | Classora',
};

export default async function DeliveryReceiptsPage() {
  const data = await fetchDeliveryDashboardData();

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <ReceiptsDesk
        testTools={showTestTools()}
        stats={data.stats}
        receipts={data.receipts}
        deadLetters={data.deadLetters}
        role={data.role}
      />
    </div>
  );
}
