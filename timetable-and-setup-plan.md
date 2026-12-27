# Timetable and school setup: issues and plan

Checked on 2026-12-09 by reading every page, server action and database function in school setup, timetable building and daily timetable use. The worst claims were re-checked by hand against the code and the local database.

Each numbered item below is one change (one PR). They are in the order I would do them: wrong results first, then the things that make the app hard to use, then missing features.

---

## Part 1: Wrong results (fix first)

### 1. Timetable clash checks look at the wrong timetables
- **Problem:** When you save a lesson, the teacher and room clash check counts lessons from *every* timetable: old ones, published ones and other drafts. After "Make changes" on a published timetable, re-saving any lesson fails with "teacher already has a class", because it clashes with its own published copy. Autofill in a second draft thinks every teacher is busy and leaves big gaps.
- **Problem:** One teacher can be put in two subjects of the same elective block (e.g. Biology and Computer at once), because lessons in the same cell are skipped by the check.
- **Problem:** Two different teachers can put two classes in the same lab at the same time. It is treated as a "joint lecture" just because the subject matches.
- **Problem:** Publish ignores real errors (clashes). It only counts warnings.
- **Problem:** Publishing a fix on the same day as the first publish is refused ("dates overlap").
- **Problem:** The class picker on a Morning timetable also lists Afternoon classes. Filling one uses the wrong period times.
- **Fix:**
  - Check clashes only against this timetable and the one in force for the same dates.
  - Exclude only the lesson's own row.
  - A joint lecture must have the same teacher.
  - Publish refuses when there are clashes.
  - Same-day re-publish replaces the earlier one.
  - The picker shows only the timetable's own shift, and saving refuses a mismatch.

### 2. Teachers assigned on the Teachers page are refused by the timetable
- **Problem:** The Teachers page saves "Mr Asif teaches 9A Physics". But the timetable only accepts a teacher listed under "Teachable Subjects", a separate page. On the local data, 82 of 96 assignments would be refused. Autofill then says "Could not place: Physics (6)" with no reason, and every hand-placed lesson asks for an "override reason".
- **Fix:**
  - Being assigned to a class's subject counts as approval to teach it.
  - Autofill says *why* a subject didn't fit: teacher not approved, teacher busy, or no free periods left.

### 3. Pages show the wrong week after a new timetable is published, and ignore holidays
- **Problem:** Publishing a timetable that starts next Monday immediately switches My Timetable, period attendance, and the parent and student pages to next week's lessons. Today's real lessons disappear.
- **Problem:** Last year's timetable is never closed when the new session starts, so both years can show together.
- **Problem:** Ramadan timings never reach parents, students or the printed timetable.
- **Problem:** On a holiday, teachers still see 8 periods to mark. They fill a register and only then get "That day is a holiday". The principal can also assign cover on a holiday.
- **Fix:**
  - Every page shows the timetable in force *on that date*.
  - Publishing a future timetable leaves today's in place until its start date.
  - Starting a new session closes the old year's timetable.
  - Parent, student and print pages use that week's timing (Ramadan included).
  - Holidays show a "Holiday: name" note instead of lessons.

### 4. Substitution suggestions and saving don't agree
- **Problem:** The suggestion list offers teachers who are absent, on leave, have left the school, or work at another campus.
- **Problem:** Saving a cover still uses the old clash check, so a teacher the list called "free" can be refused, and during Ramadan real clashes can slip through.
- **Problem:** The absent teacher can still mark attendance for the covered period, so two people mark it.
- **Fix:**
  - Suggest only active teachers of that campus who aren't absent or on leave that day.
  - Saving uses exactly the same free/busy rule as the list.
  - Only the substitute marks attendance for a covered period.

### 5. Setup pages that damage data or mislead
- **Problem:** On the Teachers page, ticking "also give these teachers to 6-B" wipes every other teacher already set in 6-B.
- **Problem:** After a new session, the Teachers and Rooms pages list every section twice (this year and last year), and the room generator creates duplicate rooms.
- **Problem:** Some room actions hide errors ("Generated 0 classrooms" with no reason).
- **Problem:** Subjects & Periods shows raw codes like `WEEKLY_PERIODS_OUT_OF_RANGE`.
- **Problem:** The class-teacher dropdown includes teachers who have left, and misses staff marked "Also teaches".
- **Problem:** Autofill doesn't check which campus a class's subjects belong to.
- **Fix:**
  - Copying sends only subjects that have a teacher.
  - These pages show only the current session's sections, and the room generator reuses existing rooms.
  - Real error messages are shown, in plain words.
  - The class-teacher dropdown uses the one shared teacher list.
  - Autofill and the subject save check the campus.

### 6. Attendance for Islamiyat and Ethics lists the whole class
- **Problem:** Islamiyat and Ethics now run side by side, but each register lists every student. Non-Muslim students get marked present in Islamiyat, or absent, which can turn their day into "absent".
- **Fix:** Students take Islamiyat or Ethics by the religion already on their record (non-Muslim → Ethics), with a per-student change on the student page for exceptions. Each register, the student timetable and exams then list only their own students.

---

## Part 2: Easy to use

### 7. Timetable page: check, fix and redo without hunting
- **"Check timetable" panel:** lists clashes, missing periods ("9A Maths 5 of 6"), teacher overloads and lessons outside timing, each linking to the cell. Shown *before* Publish, not only when Publish fails.
- **Per-class tally** beside the grid: each subject's placed periods out of the periods needed.
- **"Clear this class"** and **"Clear all and fill again"** for drafts, instead of up to 48 single clears.
- **Move and swap:** pick a lesson, then click the target cell. Swaps happen in one step, without a half-way clash.
- **Editor lists only this class's subjects**, and marks teachers who are busy at that time.
- **Clear wording:**
  - Shortfall messages name the class ("Class 9 A Physics 4 of 6"), not just "A PHY 4/6".
  - "Bucket" → "Group", "Elective block" → "Students split into groups".
  - Drafts get readable names instead of "(rev) (rev)".
  - Unwanted drafts can be deleted.

### 8. Substitutions in a few clicks
- Absences load when the page opens and when the date changes.
- **"Cover all periods"** gives each period to the best free teacher who can teach the subject and has covered least this week. The principal reviews and saves.
- "Mark absent and cover" right on the page, without going to staff attendance first.
- Period cards show clock times.
- Busy teachers are hidden behind "show busy".
- "Remove cover", plus Keep or Remove buttons on the "needs review" list (today those rows can't be acted on).

### 9. Teachers see their day at a glance
- A **"Today" card** on the teacher dashboard: today's lessons with times, the current and next period, today's covers, and a "Take attendance" button on each period.
- Covers appear inside the My Timetable grid, and today's column is highlighted.

### 10. Setup in one guided pass
- **Timetable setup checklist**, in order, each step ticked from real data with "N of M" counts and a link: Classes & sections → School days & timings → Subjects & periods → Teachers → Rooms → Build timetable.
- **Timings:**
  - "Use on: Mon … Sun" day buttons on each timing, instead of a separate "Special days" rule with a "precedence" number.
  - Ready-made timings for the afternoon shift too.
  - Plain words: "timing" and "main timing", not "template" and "segment".
- **Classes & Sections:**
  - Change a section's shift or medium.
  - Pick a home room per section.
  - Put a new class between existing ones (e.g. Prep between KG and Class 1).
  - Hide classes a campus doesn't offer.
  - "Set a current session first" instead of "fill in all fields".
- **Teachers page:**
  - Warn before switching section with unsaved changes.
  - Replace "no competency on record" with plain words.
  - Show each teacher's weekly load, marked when over the week's periods.
  - **Bulk assign:** "Mr X teaches English in all sections of Classes 6–8".
- **Rooms:** generate classrooms for all classes in one go.

---

## Part 3: Features schools expect

### 11. Smarter autofill
- Follows the workload rules already on the page (most periods a day, most in a row). Today they only produce warnings after publishing.
- Fills the hardest classes first (those sharing specialist teachers), not alphabetically.
- Spreads a subject across the week when it has to move a lesson.

### 12. Labs, rooms and teacher availability
- A subject can need a room type (Computer → Computer Lab). Autofill finds a free one.
- Elective groups get their own rooms.
- **Double periods** for practicals.
- **Teacher days off:** a part-time teacher who comes only Mon–Wed.

### 13. Science / Arts groups with their own subjects
- The Board & Groups page promises it, but Subjects & Periods can't set subjects per group, so 9-Science and 9-Arts get the same list.
- Add a group picker for classes 9–12.

### 14. Class settings per campus
- "Goes home after period N" and "class offered" are shared by all campuses today. A branch with different timings needs its own.

### 15. Cover notifications and history
- The substitute is told in the app when they are given a cover.
- A substitution history report (date range, print or CSV), and fairness ranking by covers this week or month.

### 16. Teachers without app logins
- Today every timetabled teacher needs a login first.
- Quick version: a "Create logins for all N teachers" button on the Teachers page.
- Full version: timetable staff directly, login or not.

---

## Order and size

| # | Change | Size | Needs migration |
|---|---|---|---|
| 1 | Clash checks | M | yes |
| 2 | Assigned teachers accepted, autofill reasons | M | yes |
| 3 | Timetable in force by date, Ramadan, holidays | L | yes |
| 4 | Substitution suggestions and saving agree | M | yes |
| 5 | Setup pages that damage data | M | small |
| 6 | Islamiyat/Ethics students by religion | M | yes |
| 7 | Timetable check panel, tally, clear, move/swap, wording | L | small |
| 8 | Substitutions in a few clicks | M | small |
| 9 | Teacher Today card | S | no |
| 10 | Guided setup and setup-page fixes | L | small |
| 11 | Smarter autofill | M | yes |
| 12 | Labs, double periods, days off | L | yes |
| 13 | Science/Arts subjects | M | maybe |
| 14 | Per-campus class settings | M | yes |
| 15 | Cover notifications and history | M | yes |
| 16 | Teachers without logins | S (quick) / L (full) | quick: no |

Each change gets database and browser tests, a production migration, a PR and a merge, one after another. Items 1–6 come first because they give wrong answers today without telling anyone.
