# Lists longer than 1,000 rows

The database API (PostgREST, in front of Supabase) hands back **at most 1,000 rows for one
request**, however many were asked for, and it does not say that it stopped. A read of 4,000
students arrives as 1,000 students and a success. Asking for more does not help:
`.limit(20000)` is answered with 1,000 rows as well.

The cap is `max_rows` in `supabase/config.toml` and "Max rows" under API settings in a hosted
project. Both are 1,000 unless someone changed them.

So a screen that reads a whole list and adds it up is right in a small school and quietly wrong in
a larger one. This is what the screens do instead.

## 1. Let the database count

A total or a percentage should not be worked out from rows at all.

```ts
// how many students were marked today, whatever the number
supabase.from('attendance_day').select('id', { count: 'exact', head: true }).eq('attendance_date', today);
```

The dashboard's attendance figure and the Outbox figures are counted this way. A database function
or a view that returns the total is as good.

## 2. Read every page

When the rows themselves are needed (a register that is printed, a picker of every student, a
report worked out per person), use `allRows` from `lib/supabase/all-rows.ts`. It asks for 1,000
rows at a time until a short page comes back.

```ts
const { data: students } = await allRows((from, to) =>
  supabase.from('student').select('id, name_en').eq('status', 'active').order('name_en').order('id').range(from, to),
);
```

The order must end on a column that is different for every row (`id`, or the pair of columns that
make a view's rows unique). Without it the pages can overlap and rows are repeated or lost.

## 3. Ask for ids a batch at a time

`.in('student_id', ids)` writes every id into the address of the request, and an address has a
length limit of its own: a few hundred ids and the gateway refuses the request. `allRowsFor` sends
the ids 100 at a time and reads each batch in full.

```ts
const { data: files } = await allRowsFor(submissionIds, (ids, from, to) =>
  supabase.from('homework_submission_file').select('id, submission_id').in('submission_id', ids).order('id').range(from, to),
);
```

Rows come back in the order of the query inside a batch. Sort the result yourself if you need one
order across the whole list.

## 4. A long history is paged

A log that only grows (emails sent, trigger fires, fines by loan, verification scans) is not read
in full and not cut at a fixed number either. It is read a page at a time with `readPage()`
(`lib/supabase/read-page.ts`), newest first, with `{ count: 'exact' }` so the pager can say how
many there are in all; any count or total shown beside it is asked of the database. See
[lists-forms-and-design.md](lists-forms-and-design.md#one-pager).

## What still watches for this

Not every read in the app has been through this. Most of the rest are small by nature (the classes
of a campus, the subjects of a class, one student's records). To make sure a list that outgrows one
request is found by the team and not by a parent, the server checks every answer from the database
(`lib/supabase/backend-fetch.ts`):

- a read, or a function that returns rows, that set no limit of its own (or one above the cap)
- and came back with exactly the cap

is written to the server log as `read_cut_off_at_row_limit`, with the table or function and the
columns asked for, and posted to the alert channel if one is set (`docs/monitoring.md`). The answer
is passed to the screen unchanged. The fix is then one of the four above. The filters of the request
are never written down, because they can hold names and numbers.

It reports a list of exactly 1,000 rows too, since one more row and it would be cut. Reads made
from the browser, and with the service key, do not go through this check.

If the project's cap is not 1,000, set `API_MAX_ROWS` to the same number so the check compares
against the right one.
