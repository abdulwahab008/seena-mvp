# Releasing Academy: staging, order, backups, going back

How a change gets from a merged pull request to the schools, and what to do when it goes wrong.
Read [migrations.md](migrations.md) first; this page assumes its rules.

Parts of this page describe things only the owner of the accounts can set up (a staging project,
a backup plan). They are marked **Owner**. Until they are done, the page says what the risk is.

## Fill this in once

| | Where | Value |
| --- | --- | --- |
| Production database | Supabase project ref | _owner to fill in_ |
| Staging database | Supabase project ref | _does not exist yet; see below_ |
| Production app | Vercel project, production branch `main` | _owner to fill in_ |
| Production database region | Supabase dashboard, Project Settings, General | _owner to fill in; see "Where the app runs" below_ |
| Supabase plan | decides backups (below) | _owner to fill in_ |
| Vercel plan | decides how far back a rollback can go (below) | _owner to fill in_ |
| Who may run a release | people with access to both | _owner to fill in_ |

## Three places the app runs

| | Database | App | Used for |
| --- | --- | --- | --- |
| Local | `pnpm db:start` on your machine | `pnpm dev` | Writing and testing |
| Staging | A second Supabase project | The pull request's preview deployment | Trying a release on realistic data before schools see it |
| Production | The live Supabase project | The production deployment | Schools |

### Staging (**Owner**: does not exist yet)

Without staging, the first place a migration meets real amounts of data is production.

1. Create a second, new Supabase project in the same region as production. Do not copy
   production's data into it: it holds children's and parents' personal details. Build it from the
   migrations (`supabase link --project-ref <staging-ref>`, then `supabase db push`) and fill it
   with made-up schools.
2. Give it the same Auth settings as production (sign-up off, the access-token hook, the two
   sign-in hooks; [sign-in-security.md](sign-in-security.md)) and the scheduler set-up in
   [background-jobs.md](background-jobs.md).
3. In Vercel, set the Preview values of `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to the staging project's, and
   give Preview its own values for every secret in `.env.example`. Never give Preview a production
   key: every pull request's preview would then write to the schools' data. A change to these
   values applies to deployments made after it, not to existing ones.
4. From then on every pull request has a preview deployment that talks to staging.

A Supabase persistent branch does the same job as a second project and is set up from the
dashboard; a second project is described here because it works on every plan.

### Where the app runs (**Owner**: to decide)

A page makes a dozen or more calls from the app to the database, one after another, so the distance
between the two matters more than the distance between the school and the app. The app's region
is the `regions` line in `vercel.json`, today `hnd1` (Tokyo). The database's region was chosen
when the Supabase project was created and is not recorded in this repository.

1. Read the database's region in the Supabase dashboard (Project Settings, General) and write it
   in the table above.
2. Set `regions` in `vercel.json` to the Vercel region in the same place: `bom1` for Mumbai
   (`ap-south-1`), `sin1` for Singapore (`ap-southeast-1`), `hnd1` for Tokyo (`ap-northeast-1`).
   If they already match, change nothing.
3. Mumbai is the closest of these to Pakistan. A Supabase project cannot be moved between
   regions: it means a new project and a restore into it (see "Backups"), with the app pointed at
   the new project afterwards. Do that only once staging exists and the restore has been practised
   there.
4. Before and after a change, time a busy page (the dashboard, the fee counter) in the browser's
   network panel, a few times each, and keep the two figures. If the page is not faster, go back.

## The order of a release

With Vercel connected to the repository, merging to `main` creates a production deployment of the
app straight away. The database is changed by a person, with a command. So there is always a moment when one of them is new and the
other old, and the order matters:

**Database first, then the app.**

New code needs the new tables and columns. Old code does not mind them, because a migration only
adds ([migrations.md](migrations.md), "Removing or renaming"). The other order shows schools a
screen that asks for a column that is not there yet.

1. **The pull request is approved and CI is green.** From here on its migration files are frozen:
   once a file has been applied to staging or production it is never edited, merged or not.
2. **Staging.** Apply the migrations and look at the preview deployment.

   ```bash
   supabase link --project-ref <staging-ref>
   ```

   ```bash
   supabase db push --dry-run
   ```

   ```bash
   supabase db push
   ```

   Then walk through the smoke list below on the pull request's preview deployment.
3. **Production, backup.** Check that today's backup exists, or take one (next section), before a
   migration that changes or removes existing data.
4. **Production, database.**

   ```bash
   supabase link --project-ref <production-ref>
   ```

   ```bash
   supabase db push --dry-run
   ```

   Read the list it prints. It must be exactly the files of this pull request. Then:

   ```bash
   supabase db push
   ```

   Pick a quiet time for anything that touches a large table: after school hours in Pakistan.
5. **Production, app.** Merge the pull request. Vercel builds and deploys `main`.
6. **Check.** `https://<site>/api/health` answers `{"status":"ok"}`; sign in; walk the smoke list. If the release
   added or changed a scheduled job, make sure it is registered
   ([background-jobs.md](background-jobs.md)).

### If a migration fails half-way

A file is all or nothing, and `supabase db push` stops at the first file that fails. Files before
it are applied; the failed one and those after it are not. The app is still the old version and
still works, because nothing was merged. Fix the cause and run `supabase db push` again. If the
failed file itself is wrong and has not been applied anywhere, it can still be corrected in the
pull request.

A `lock timeout` failure means the table was busy. Nothing was changed. Run it again, at a
quieter time if it keeps happening.

### Smoke list

Five minutes, on staging before the release and on production after it:

- Sign in as an owner; the dashboard loads.
- Open a student; open the fee ledger of that student.
- Collect a small fee at the counter and print the receipt (a PDF).
- Mark attendance for one class.
- Open the parent portal as a parent.
- The Outbox shows queued messages moving.

Add the screens the release changed.

### One time only: the audit-fix branch

The migrations of the audit work (97 files, `20270105010000` to `20270122070000`; the list and the
whole procedure are in `RELEASE_TO_PRODUCTION.md` at the top of the repository) include 15 that sort
before two files that `main` already had (`20270106000100`, `20270107000100`). `supabase db push` refuses to
apply files that sort before one production has already run. For this one release use:

```bash
supabase db push --include-all
```

They give the same result in either order: the two files on `main` add one policy to two tables
and replace one function, and none of the 15 creates or changes those. Every later migration must
sort after the newest file, and the migration check enforces it.

## Backups

**Owner: find out which of these applies, and write it in the table at the top.**

| Supabase plan | What exists without doing anything |
| --- | --- |
| Free | No backups you can restore. Take your own (below), every day, before anything else on this page matters. |
| Pro | A backup every day, kept 7 days |
| Team | A backup every day, kept 14 days |
| Enterprise | A backup every day, kept 30 days |

Point-in-time recovery is a paid extra on the paid plans. With it the database can be put back to
any minute; without it, to the last daily backup, and everything entered since is lost: for a
school, up to a day of fee receipts and attendance.

What a database backup does not contain: the files in Storage (student photos, uploaded
documents, generated PDFs). Deleting a file there is final.

### Taking a backup yourself

Against the linked project, into three files:

```bash
supabase db dump -f roles.sql --role-only
```

```bash
supabase db dump -f schema.sql
```

```bash
supabase db dump -f data.sql --use-copy --data-only
```

The files contain every school's data. Keep them where production secrets are kept, not on a
laptop and never in the repository.

### Restoring

From the dashboard: Database, Backups, choose the backup, restore. The project is unavailable
while it restores, and everything written after the backup is gone. Tell the schools before, not
after.

Restoring is the last resort. Before it, ask whether a new migration that repairs the damage
would do: it loses nothing.

**Practise it once on staging.** A backup nobody has restored is a hope. Restore a dump into the
staging project, sign in, and write down how long it took.

For a rehearsal, use synthetic records and a separate destination. Check the restore log for
errors and compare the students, challans, roles and access policies against the source.
Test sign-in through the restored Auth service for an owner, principal and accountant.
Download a sample file from the separate storage backup as well.

- A database restored under a different name can inherit UTC from its template. From a fresh
  connection, run `show timezone` and verify `Asia/Karachi` as required by migration
  `20260806001300_school_time_zone.sql`. If it differs, set the time zone on the **restored**
  database and reconnect. Check the posting date of a fee receipt around midnight in Pakistan.
- In a bare Postgres database the Supabase extension setup may not recreate the
  `graphql_public.graphql` wrapper before its grants run. Use a matching Supabase environment.
  For a local custom archive, include the source wrapper definition from
  `pg_get_functiondef('graphql_public.graphql(text,text,jsonb,jsonb)'::regprocedure)`
  before restoring the wrapper's grants if it is absent. Keep the grants and verify them.
- Reconfigure the restored worker endpoint with staging-only settings before enabling jobs.
  Confirm a successful worker response and an actual exported file after recovery.

## Going back

### The app

In Vercel: the project's Deployments, the last good production deployment, Instant Rollback. It
points the site at that earlier build without rebuilding, so it takes seconds.

- On the Hobby plan only the deployment just before the current one can be chosen. On Pro and
  above, any earlier production deployment.
- The earlier build keeps the settings it was built with. A secret changed since then is not in it.
- After a rollback Vercel stops putting new deployments live by itself. Merging to `main` no
  longer releases anything until someone promotes a deployment (`vercel promote <deployment>` or
  the Promote button). Do that when the fix is ready.

Because migrations only add, the previous version of the app works against the new database.
Rolling the app back is safe without touching the database.

### The database

There are no "down" migrations. To undo a change, write a new migration that reverses it, and
release it the normal way. This is also why removing a column takes three releases: by the time
it is dropped, no version of the app that could come back still uses it.

Restore from a backup only when data was destroyed and cannot be rebuilt.

## Dependency advisories

`pnpm check:deps` asks the package registry which known security advisories apply to the versions
in the lockfile, and fails on a high or critical one that reaches a package Academy ships. It runs
every Monday and whenever the lockfile changes (`.github/workflows/dependency-audit.yml`).

When it fails:

1. Upgrade the package if a fixed version is in range: `pnpm update -r --depth 99 <package>`.
2. If it cannot be upgraded yet, read the advisory, decide whether Academy is exposed, and record
   the decision in `scripts/audit-accepted.json` with the reason and a date to look again. After
   that date the entry stops counting and the check fails again.

An entry there is a decision somebody made, with their reasoning. It is not a way to make a red
build green.

## Before every release

- [ ] CI is green on the pull request.
- [ ] Migrations follow [migrations.md](migrations.md); nothing merged was edited.
- [ ] Tried on staging, smoke list walked. _(Not possible until staging exists.)_
- [ ] A backup from today exists, or one was taken, if the release changes existing data.
- [ ] `supabase db push --dry-run` on production lists exactly this release's files.
- [ ] Database first. Then merge.
- [ ] `/api/health` says `ok`; smoke list walked on production.
- [ ] Someone is watching the alerts for the next hour ([monitoring.md](monitoring.md)).
