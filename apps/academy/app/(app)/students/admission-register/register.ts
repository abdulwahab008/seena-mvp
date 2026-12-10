import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';

const uuid = z.string().uuid();

export type RegisterFilters = { session?: string; class?: string };

export function parseRegisterFilters(sp: Record<string, string | null | undefined>): RegisterFilters {
  return {
    session: uuid.safeParse(sp.session).success ? sp.session! : undefined,
    class: uuid.safeParse(sp.class).success ? sp.class! : undefined,
  };
}

export async function loadAdmissionRegister(f: RegisterFilters) {
  const supabase = await supabaseServer();
  // The whole register, a page at a time. It is the school's statutory record of every admission,
  // on screen and in the CSV, and a function's answer stops at 1,000 rows like any other read: a
  // school past its 1,000th admission got a register that ended there.
  const res = await allRows((from, to) =>
    supabase.rpc('admission_register', { p_session_id: f.session, p_class_level_id: f.class }).order('gr_number').order('student_id').range(from, to),
  );
  // The RPC orders GR numbers as text (10, 100, 1000, 11...); a register reads in number order.
  res.data.sort((a, b) => a.gr_number.localeCompare(b.gr_number, 'en', { numeric: true }));
  return res;
}
