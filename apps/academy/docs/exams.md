# Exams: who sees marks and results, and when

## Results reach families only when the school releases them

Approving the last paper of a section works out that section's results straight away, as before.
Staff see them on Exams, Results and on Tabulation. Parents and students do not, until someone
releases them.

**Exams, Results, "Release to parents"** lists every section of the term's campus:

| The row says | It means |
|---|---|
| Nothing yet. Waiting for every paper to be approved. | There is no result to release. |
| Not released | Results are worked out. Nobody outside the school can see them. |
| Marks corrected. Recompute before releasing. | Marks were changed after the results were worked out. |
| Released, with the date and who released | Parents and students of the section can see the results. |

"Release all that are ready" releases every ready section in one go, so a whole class sees its
results on the same day. One section can be released on its own, and a release can be taken back
(the results go out of sight again; nothing is deleted).

The owner, principal, vice principal and exam controller can release and take back. Teachers
cannot, and do not see the list.

What the release holds back, for parents and students: subject results, positions, report cards
and their PDF files, the portal's result page and report-card list, and the result text messages
sent from Tabulation (the send is refused with "release the results first"). The fee-default rule
still applies on top: a released result stays hidden from a family whose result is withheld.

Chapter mastery in the portal is built from per-question marks, not from the term result. For
parents and students it now lists only papers whose result is released.

### When this is first deployed

Every section that already had results is recorded as released at deploy time, so nothing a
family can see today disappears. From then on, new results wait for a release.

## A paper cannot be changed under the marks

Exams, Subjects sets each paper's parts (theory, practical and so on) and their maximum marks.
Once marks exist, changing the paper would change what those marks mean, so:

| What is tried | What happens |
|---|---|
| Saving the same set-up again | Nothing changes; no error. |
| Any change after a section's marks are approved | Refused. Unlock the marks first (Mark Review, Emergency unlocks; the database's messages call this a "break-glass" unlock). |
| Removing a part that has marks entered | Refused. Clear those marks first. |
| Lowering a maximum below a mark already entered | Refused; the message names the highest mark entered. |
| Deleting a paper with approved marks | Refused. |
| Deleting a paper with marks or attendance entered | Refused. Clear them first. |
| Renaming a part, adding a part, raising a maximum (nothing approved) | Allowed. |

A paper with no marks at all can still be changed or deleted freely.

## Who can read a class's mark sheet

The mark sheet (Exams, Marks) shows marks only to the people the marks table itself allows: the
owner, the campus's principal, vice principal and exam controller, and the teacher assigned to
that subject for that section. Anyone else who opens a sheet sees the student list with blank
cells and a note that the marks are not shown.

## How the mark grid saves

Marks save by themselves a moment after typing. If the connection drops:

- the typed marks stay on screen and stay queued;
- a yellow bar says how many are not saved yet, with "Save now" and "Discard";
- the grid keeps trying, waiting a little longer each time (2 seconds up to 30);
- changing section or subject, or closing the tab, warns first while anything is unsaved.

A mark the server refuses (for example above the maximum) goes back into the queue with its
message, and a newer edit to the same cell is never overwritten by an older answer.
