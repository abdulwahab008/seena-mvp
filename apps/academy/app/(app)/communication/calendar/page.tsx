import { fetchCampusEventsDashboardData } from './actions';
import type { ComponentProps } from 'react';
import { CalendarDesk } from './calendar-desk';

// A database view reports every column as possibly empty; the desk declares the shape it shows.
type DeskProps = ComponentProps<typeof CalendarDesk>;

export const metadata = {
  title: 'Campus Events & Calendar | Communication Desk',
};

export default async function CampusCalendarPage() {
  const data = await fetchCampusEventsDashboardData();

  return (
    <div className="space-y-6">
      <CalendarDesk
        events={data.events as unknown as DeskProps['events']}
        campuses={data.campuses}
      />
    </div>
  );
}
