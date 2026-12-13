import { Metadata } from 'next';
import { getStaffLoans, getStaffOptions } from '../actions';
import { LoansDesk } from './loans-desk';
import { frameActor } from '@/lib/frame';

export const metadata: Metadata = {
  title: 'Staff Loans & Advances',
};

export default async function StaffLoansPage() {
  const [loans, staffList, actor] = await Promise.all([
    getStaffLoans(null),
    getStaffOptions(null),
    frameActor(),
  ]);
  const canDecide = actor?.role === 'owner' || actor?.role === 'super_admin';

  return (
    <div className="space-y-6">
      <LoansDesk initialLoans={loans} staffList={staffList} canDecide={canDecide} />
    </div>
  );
}
