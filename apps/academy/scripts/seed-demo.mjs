#!/usr/bin/env node
// Builds one demo school in the LOCAL database, so a new developer has something to sign in to
// (audit finding DB-15).
//
//   pnpm db:seed:demo
//
// What you get: a school with two classes, 24 students with a parent each, a published fee
// structure, this month's fee challans, and three people who can sign in (owner, principal,
// accountant). The script prints their emails and the password when it finishes.
//
// It is a script and not supabase/seed.sql for two reasons. A person who can sign in has to be
// created through the Auth admin API; a row written by SQL has no usable password. And seed.sql
// runs on every `supabase db reset`, including the one before the test suites, which expect an
// empty database.
//
// It refuses to run against anything but a local stack.
import { createClient } from '@supabase/supabase-js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(appRoot, '.env.local'));
} catch {
  // No .env.local: the variables may be set in the environment instead.
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !serviceKey || !anonKey) {
  console.error('Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (copy .env.example to .env.local; `pnpm db:start` prints the values).');
  process.exit(1);
}
const host = new URL(url).hostname;
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
  console.error(`Refusing to run: ${host} is not a local database. The demo school is for local development only.`);
  process.exit(1);
}

const SLUG = 'demo-school';
const PASSWORD = 'demo-password-123!';
const PEOPLE = [
  { email: 'owner@demo-school.test', role: 'owner', name: 'Ayesha Malik (Owner)' },
  { email: 'principal@demo-school.test', role: 'principal', name: 'Imran Qureshi (Principal)' },
  { email: 'accountant@demo-school.test', role: 'accountant', name: 'Sana Tariq (Accountant)' },
];
const GIRLS = ['Amna', 'Fatima', 'Hira', 'Maryam', 'Zainab', 'Iqra'];
const BOYS = ['Ali', 'Bilal', 'Hamza', 'Usman', 'Saad', 'Zain'];
const FATHERS = ['Tariq', 'Imran', 'Asif', 'Kashif', 'Nadeem', 'Shahid', 'Rashid', 'Khalid', 'Naveed', 'Faisal', 'Adnan', 'Waqar'];
const FAMILIES = ['Ahmed', 'Khan', 'Hussain', 'Raza', 'Sheikh', 'Butt', 'Chaudhry', 'Siddiqui', 'Farooq', 'Javed', 'Aslam', 'Nawaz'];

const db = createClient(url, serviceKey, { auth: { persistSession: false } });
const must = (r, what) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
};

const existing = must(await db.from('tenant').select('id').eq('slug', SLUG).maybeSingle(), 'look for the demo school');
if (existing) {
  // Challans are the last thing this script makes, so their presence says the school is complete.
  const done = await db.from('fee_challan').select('id', { count: 'exact', head: true }).eq('tenant_id', existing.id);
  if (done.error) throw new Error(`look at the demo school: ${done.error.message}`);
  if (!done.count) {
    console.error('The demo school is there but unfinished: an earlier run stopped half-way.');
    console.error('Start again from nothing: pnpm db:reset, then pnpm db:seed:demo.');
    process.exit(1);
  }
  console.log(`The demo school is already there. Sign in at http://127.0.0.1:3011/login as ${PEOPLE[0].email} with the password ${PASSWORD}`);
  console.log('To start again from nothing: pnpm db:reset, then pnpm db:seed:demo.');
  process.exit(0);
}

const tenant = must(await db.rpc('provision_tenant', { p_slug: SLUG, p_legal_name: 'Demo Public School', p_owner_email: PEOPLE[0].email }), 'create the school');
const campus = must(await db.from('campus').select('id').eq('tenant_id', tenant).single(), 'read the campus');
const session = must(await db.from('academic_session').select('id').eq('tenant_id', tenant).single(), 'read the school year');

for (const person of PEOPLE) {
  const created = await db.auth.admin.createUser({ email: person.email, password: PASSWORD, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(`create ${person.email}: ${created.error?.message ?? 'no user returned'}`);
  must(await db.from('app_user').insert({ user_id: created.data.user.id, tenant_id: tenant, app_role: person.role, full_name: person.name }), `add ${person.email} to the school`);
  must(await db.from('user_campus').insert({ user_id: created.data.user.id, tenant_id: tenant, campus_id: campus.id }), `give ${person.email} the campus`);
}

// Everything below is done as the owner, through the same database functions the screens call,
// so the demo data obeys every rule real data does.
const owner = createClient(url, anonKey, { auth: { persistSession: false } });
must(await owner.auth.signInWithPassword({ email: PEOPLE[0].email, password: PASSWORD }), 'sign in as the owner');

const allLevels = must(await db.from('class_level').select('id, code, ordinal').eq('tenant_id', tenant).eq('is_active', true).order('ordinal'), 'read the classes');
const levels = ['1', '2'].map((code) => allLevels.find((l) => l.code === code));
if (levels.some((l) => !l)) throw new Error('The new school does not have classes 1 and 2; the class list may have changed.');

must(await owner.rpc('seed_default_fee_heads', { p_tenant_id: tenant }), 'fee heads');
const tuition = must(await db.from('fee_head').select('id').eq('tenant_id', tenant).eq('code', 'TUITION').single(), 'read the tuition fee head');
const structure = must(await owner.rpc('create_draft_structure', { p_campus_id: campus.id, p_session_id: session.id }), 'fee structure');
// A fee structure can only be published when every class has a tuition fee, so every class gets
// one, rising by 500 a class. Only classes 1 and 2 get children.
const tuitionOf = (level) => 8000 + 500 * allLevels.indexOf(level);
for (const level of allLevels) {
  must(await owner.rpc('add_structure_line', { p_structure_id: structure, p_class_id: level.id, p_fee_head_id: tuition.id, p_amount_paisa: tuitionOf(level) * 100, p_frequency: 'monthly' }), `fee for class ${level.code}`);
}

let students = 0;
for (const [i, level] of levels.entries()) {
  const section = must(await owner.rpc('create_section', { p_campus_id: campus.id, p_session_id: session.id, p_class_level_id: level.id, p_name: 'A', p_capacity: 40 }), `section ${level.code}-A`);
  for (let n = 0; n < 12; n += 1) {
    const girl = n % 2 === 0;
    const family = FAMILIES[n];
    // The second class gets different first names, so two children of one father are not namesakes.
    const first = (girl ? GIRLS : BOYS)[(Math.floor(n / 2) + i * 3) % 6];
    const father = `${FATHERS[n]} ${family}`;
    const student = must(
      await owner.rpc('create_student', { p_campus_id: campus.id, p_name_en: `${first} ${family}`, p_dob: `${2019 - i}-0${(n % 9) + 1}-15`, p_gender: girl ? 'female' : 'male', p_father_name_en: father }),
      `student ${first} ${family}`,
    );
    must(await owner.rpc('enrol_student', { p_section_id: section, p_student_id: student }), `enrol ${first} ${family}`);
    // One parent per student. No phone number: a made-up number could belong to a real person, and
    // a developer may have a real SMS gateway configured.
    const guardian = must(await owner.rpc('fn_find_or_create_guardian', { p_name_en: father }), `parent of ${first} ${family}`);
    must(await owner.rpc('link_guardian', { p_student_id: student, p_guardian_id: guardian, p_relationship: 'father', p_is_primary: true, p_receives_billing: true }), `link the parent of ${first} ${family}`);
    students += 1;
  }
}

must(await owner.rpc('publish_fee_structure', { p_structure_id: structure }), 'publish the fee structure');
// The school's month, not UTC's: enrolments are dated in Pakistan time.
const period = `${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7)}-15`;
must(await owner.rpc('generate_challans', { p_campus_id: campus.id, p_session_id: session.id, p_period: period, p_dry_run: false }), "this month's challans");
const issued = await db.from('fee_challan').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant);
if (issued.error) throw new Error(`count the challans: ${issued.error.message}`);

console.log(`Demo Public School is ready: ${students} students in two classes, ${issued.count} fee challans issued for this month.`);
console.log('');
console.log('Sign in at http://127.0.0.1:3011/login (after `pnpm dev`):');
for (const person of PEOPLE) console.log(`  ${person.role.padEnd(11)} ${person.email}`);
console.log(`  password    ${PASSWORD}`);
