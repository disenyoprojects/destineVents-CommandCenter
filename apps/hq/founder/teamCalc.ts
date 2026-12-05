// Team delivery for the founder view (Audit 2, Phase 6), from Intern Center
// tasks and timesheets. Uses the Intern Center's own rules so the figures
// match its screens: a task is done once 'completed' or 'reviewed'; overdue
// is past its due date and still open (apps/icc/tasks/tasks.ts isOverdue);
// hours are approved timesheet hours (calcTimesheetStats). Pure; unit-tested
// in teamCalc.test.ts.

export interface TeamTask {
  assigned_to: string | null;
  status: string;
  due_date: string | null;
  completed_at?: string | null;            // migration 028
  completed_at_estimated?: boolean;
}

export interface TeamTimesheet {
  intern_id: string;
  date: string;
  hours: number;
  status: string;
}

export interface TeamPerson {
  userId: string;
  name: string;
  hours: number;
  tasksDone: number;
  overdue: number;
}

export interface TeamDelivery {
  tasksDone: number;
  onTimePct: number | null;      // of tasks done in the period that had a due date
  estimatedCount: number;        // done dates that are estimates (before migration 028)
  overdueNow: number;
  hours: number;
  people: TeamPerson[];
}

const DONE = ['completed', 'reviewed'];
const NOT_OVERDUE = [...DONE, 'on_hold'];

const isOverdue = (t: TeamTask, today: string) =>
  !!t.due_date && !NOT_OVERDUE.includes(t.status) && t.due_date < today;

// The completion day in the user's own calendar, like the rest of HQ.
const dayOf = (ts: string | null | undefined): string | null => {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function teamDelivery(
  tasks: TeamTask[], sheets: TeamTimesheet[], users: { id: string; name: string }[],
  range: { from: string; to: string }, today: string,
): TeamDelivery {
  const inRange = (day: string | null) => !!day && day >= range.from && day <= range.to;
  const done = tasks.filter(t => DONE.includes(t.status) && inRange(dayOf(t.completed_at)));
  const withDue = done.filter(t => t.due_date);
  const onTime = withDue.filter(t => (dayOf(t.completed_at) ?? '') <= (t.due_date ?? ''));
  const approved = sheets.filter(s => s.status === 'approved' && inRange(s.date));

  const ids = new Set([
    ...done.map(t => t.assigned_to), ...approved.map(s => s.intern_id),
    ...tasks.filter(t => isOverdue(t, today)).map(t => t.assigned_to),
  ].filter((x): x is string => !!x));
  const people = [...ids].map(userId => ({
    userId,
    name: users.find(u => u.id === userId)?.name ?? 'Former member',
    hours: approved.filter(s => s.intern_id === userId).reduce((s, x) => s + (Number(x.hours) || 0), 0),
    tasksDone: done.filter(t => t.assigned_to === userId).length,
    overdue: tasks.filter(t => t.assigned_to === userId && isOverdue(t, today)).length,
  })).sort((a, b) => b.hours - a.hours || b.tasksDone - a.tasksDone);

  return {
    tasksDone: done.length,
    onTimePct: withDue.length ? (onTime.length / withDue.length) * 100 : null,
    estimatedCount: done.filter(t => t.completed_at_estimated).length,
    overdueNow: tasks.filter(t => isOverdue(t, today)).length,
    hours: approved.reduce((s, x) => s + (Number(x.hours) || 0), 0),
    people,
  };
}
