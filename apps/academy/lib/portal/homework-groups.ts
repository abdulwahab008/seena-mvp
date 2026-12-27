// Submission status belongs to the selected enrolment, not to the whole section.
// A completed task never becomes overdue again when the due date passes.
export function homeworkGroups<T extends { id: string | null; is_overdue: boolean | null }>(
  tasks: T[],
  submissions: { homework_id: string; status: string }[],
) {
  const byTask = new Map(submissions.map((s) => [s.homework_id, s.status]));
  const groups: Record<'overdue' | 'pending' | 'submitted' | 'reviewed', T[]> = {
    overdue: [],
    pending: [],
    submitted: [],
    reviewed: [],
  };
  for (const task of tasks) {
    const status = task.id && byTask.get(task.id);
    if (status === 'checked') groups.reviewed.push(task);
    else if (status === 'submitted') groups.submitted.push(task);
    else if (task.is_overdue) groups.overdue.push(task);
    else groups.pending.push(task);
  }
  return (Object.keys(groups) as (keyof typeof groups)[]).map((state) => ({
    state,
    tasks: groups[state],
    action:
      state === 'reviewed'
        ? ('hw.viewFeedback' as const)
        : state === 'submitted'
          ? ('hw.viewSubmission' as const)
          : ('hw.submitWork' as const),
  }));
}
