import { Metadata } from 'next';
import { getStaffLoans, getStaffOptions } from '../actions';
import { getCurrentActor } from '@/lib/hr/current-role';
import { LoansDesk } from './loans-desk';

export const metadata: Metadata = {
  title: 'Staff Loans & Advances | Payroll | Classora',
};

export default async function StaffLoansPage() {
  const [loans, staffList, actor] = await Promise.all([
    getStaffLoans(null),
    getStaffOptions(null),
    getCurrentActor(),
  ]);
  const canDecide = actor?.role === 'owner' || actor?.role === 'super_admin';

  return (
    <div className="space-y-6">
      <LoansDesk initialLoans={loans} staffList={staffList} canDecide={canDecide} />
    </div>
  );
}
