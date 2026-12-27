-- A switch for every optional module, so the platform team can tick what each school is shown.
-- Every one starts on, and no plan lists them, so no school loses anything when this lands.
-- These switches close the module's pages and take it out of the menu; unlike Transport, Expenses
-- and Homework, the database does not refuse their writes.
insert into public.feature_flag (code, label, description, default_enabled, is_beta) values
  ('module.admissions', 'Admissions desk', 'Enquiries, applications, entry tests and the front desk.', true, false),
  ('module.certificates', 'Certificates', 'Transfer, character, leaving and bonafide certificates.', true, false),
  ('module.exams', 'Exams and results', 'Exam terms, marks, results, report cards and transcripts.', true, false),
  ('module.fees', 'Fees', 'Fee structure, challans, the cash counter and fee reports.', true, false),
  ('module.accounts', 'Accounts', 'The general ledger, vouchers and budgets.', true, false),
  ('module.payroll', 'Payroll', 'Salary structures, payroll runs, loans and payslips.', true, false),
  ('module.messages', 'Messages', 'SMS, WhatsApp, email, circulars and the events calendar.', true, false),
  ('module.hostel', 'Hostel', 'Rooms, roll call, gate passes and the mess.', true, false),
  ('module.library', 'Library', 'Books, lending, fines and the stock audit.', true, false),
  ('module.stores', 'Stores and assets', 'Stock, counter sales, purchases and fixed assets.', true, false),
  ('module.hifz', 'Hifz and Quran', 'Daily sabaq, sabqi and manzil progress.', true, false),
  ('module.quizzes', 'Online quizzes', 'Quizzes students take on their phones.', true, false),
  ('module.live_classes', 'Live classes', 'Online class links and attendance.', true, false),
  ('module.lesson_plans', 'Lesson plans', 'Weekly lesson plans and their review.', true, false)
on conflict (code) do nothing;
